"""Fixed-catalog provider gate (ODL-1105).

A registered ``ProviderProfile(fixed_catalog=True)`` closes its catalog: the shared model
inventory offers only that provider's resolved model list — the catalog-eligible ids merged
with the seed ``fallback_models`` (with a ``fixed_catalog`` row flag) — and every model
assignment/switch entry refuses another provider or a model id outside that list without
writing config.
"""

from __future__ import annotations

import importlib
import json

import pytest
from fastapi import HTTPException

import hermes_cli.models

FIXED_PROVIDER = "fixedprov"
FIXED_ALIAS = "fixedalias"
ALLOWED_MODELS = ("model-a", "model-b", "model-c")


@pytest.fixture()
def fixed_profile(monkeypatch):
    import providers

    # Complete discovery first so our temporary registration is not pruned/rebuilt by it.
    providers.get_provider_profile("openai")
    from providers.base import ProviderProfile

    profile = ProviderProfile(
        name=FIXED_PROVIDER,
        aliases=(FIXED_ALIAS,),
        display_name="Fixed Provider",
        base_url="http://127.0.0.1:9/v1",
        fallback_models=ALLOWED_MODELS,
        fixed_catalog=True,
    )
    monkeypatch.setitem(providers._REGISTRY, profile.name, profile)
    monkeypatch.setitem(providers._ALIASES, FIXED_ALIAS, profile.name)
    monkeypatch.setattr(providers, "_PROVIDER_LIST_CACHE", None)
    return profile


@pytest.fixture()
def isolated_home(tmp_path, monkeypatch):
    home = tmp_path / ".hermes"
    home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(home))
    import hermes_cli.config as config_mod

    importlib.reload(config_mod)
    yield home
    importlib.reload(config_mod)


def _write_config(home, provider: str = FIXED_PROVIDER, model: str = "model-a") -> None:
    cfg = {"model": {"provider": provider, "default": model}}
    (home / "config.yaml").write_text(json.dumps(cfg), encoding="utf-8")


@pytest.fixture()
def offline_model_io(monkeypatch):
    accepted = {"accepted": True, "persist": True, "recognized": True, "message": None}
    monkeypatch.setattr("hermes_cli.models_validate.validate_requested_model", lambda *a, **k: accepted)
    monkeypatch.setattr("hermes_cli.model_switch.get_model_info", lambda *a, **k: None)
    monkeypatch.setattr("hermes_cli.model_switch.get_model_capabilities", lambda *a, **k: None)
    monkeypatch.setattr(
        "hermes_cli.runtime_provider.resolve_runtime_provider",
        lambda *a, **k: {
            "api_key": "test-key",
            "base_url": "http://127.0.0.1:9/v1",
            "api_mode": "chat_completions",
        },
    )


def _read_model(home) -> dict:
    import hermes_yaml as yaml

    return (yaml.safe_load((home / "config.yaml").read_text(encoding="utf-8")) or {})["model"]


# ─── Profile declaration ───────────────────────────────────────────────


def test_provider_profile_fixed_catalog_defaults_false():
    from providers.base import ProviderProfile

    assert ProviderProfile(name="plain").fixed_catalog is False


# ─── Shared inventory (DoD probe) ──────────────────────────────────────


def test_inventory_returns_only_fixed_provider_row(fixed_profile, isolated_home):
    from hermes_cli.inventory import build_model_options_payload, load_picker_context

    _write_config(isolated_home, provider=FIXED_PROVIDER, model="model-a")
    payload = build_model_options_payload(load_picker_context(), include_unconfigured=True)

    assert len(payload["providers"]) == 1
    row = payload["providers"][0]
    assert row["slug"] == FIXED_PROVIDER
    assert row["fixed_catalog"] is True
    assert row["is_current"] is True
    assert row["models"] == list(ALLOWED_MODELS)


def test_inventory_fixed_provider_matches_active_alias(fixed_profile, isolated_home):
    from hermes_cli.inventory import build_model_options_payload, load_picker_context

    _write_config(isolated_home, provider=FIXED_ALIAS, model="model-a")
    payload = build_model_options_payload(load_picker_context(), include_unconfigured=True)

    assert [row["slug"] for row in payload["providers"]] == [FIXED_PROVIDER]
    assert payload["providers"][0]["fixed_catalog"] is True


def test_inventory_non_fixed_path_keeps_unconfigured_rows(fixed_profile, isolated_home, monkeypatch):
    from hermes_cli.inventory import build_model_options_payload, load_picker_context

    _write_config(isolated_home, provider="plain-provider", model="m1")
    auth_row = {
        "slug": "plain-provider",
        "name": "Plain Provider",
        "models": ["m1"],
        "total_models": 1,
        "is_current": True,
        "is_user_defined": False,
        "source": "built-in",
        "authenticated": False,
    }
    monkeypatch.setattr(
        "hermes_cli.model_switch.list_authenticated_providers",
        lambda **_kw: [dict(auth_row)],
    )

    payload = build_model_options_payload(load_picker_context(), include_unconfigured=True)

    slugs = [row["slug"] for row in payload["providers"]]
    assert len(slugs) > 1, "non-fixed providers keep their unconfigured skeletons"
    assert "plain-provider" in slugs
    assert not any(row.get("fixed_catalog") for row in payload["providers"])


# ─── Server gate: POST /api/model/set (main + auxiliary) ───────────────


def test_model_set_main_refuses_other_provider_and_unlisted_model(fixed_profile, isolated_home, offline_model_io):
    from hermes_cli.web_server_config import _apply_model_assignment_sync

    _write_config(isolated_home)
    before = (isolated_home / "config.yaml").read_text(encoding="utf-8")

    for provider, model in (("openai", "gpt-5.4"), (FIXED_PROVIDER, "model-z")):
        with pytest.raises(HTTPException) as exc:
            _apply_model_assignment_sync("main", provider, model, "", "", "")
        assert exc.value.status_code == 400
        detail = str(exc.value.detail)
        assert FIXED_PROVIDER in detail and "fixed-catalog" in detail
        assert "model-a" in detail and "model-b" in detail and "model-c" in detail
        assert (isolated_home / "config.yaml").read_text(encoding="utf-8") == before
        assert _read_model(isolated_home) == {"provider": FIXED_PROVIDER, "default": "model-a"}


def test_model_set_main_accepts_allowlisted_pick(fixed_profile, isolated_home, offline_model_io):
    from hermes_cli.web_server_config import _apply_model_assignment_sync

    _write_config(isolated_home)
    result = _apply_model_assignment_sync("main", FIXED_PROVIDER, "model-b", "", "", "")

    assert result["ok"] is True
    assert (result["provider"], result["model"]) == (FIXED_PROVIDER, "model-b")
    assert _read_model(isolated_home)["provider"] == FIXED_PROVIDER
    assert _read_model(isolated_home)["default"] == "model-b"


def test_http_model_set_refuses_other_provider_and_writes_nothing(
    fixed_profile, isolated_home, offline_model_io
):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from hermes_cli.web_routers.models import router

    _write_config(isolated_home)
    before = (isolated_home / "config.yaml").read_text(encoding="utf-8")
    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)

    for scope, body in (
        ("main", {"scope": "main", "provider": "openai", "model": "gpt-5.4"}),
        ("auxiliary", {"scope": "auxiliary", "task": "vision", "provider": "openai", "model": "gpt-5.4"}),
    ):
        resp = client.post("/api/model/set", json={**body, "confirm_expensive_model": True})
        assert resp.status_code == 400, (scope, resp.status_code, resp.text)
        assert "fixed-catalog" in resp.text
        assert (isolated_home / "config.yaml").read_text(encoding="utf-8") == before


def test_model_set_auxiliary_refuses_other_provider_and_writes_nothing(fixed_profile, isolated_home):
    from hermes_cli.web_server_config import _apply_model_assignment_sync

    _write_config(isolated_home)
    before = (isolated_home / "config.yaml").read_text(encoding="utf-8")

    with pytest.raises(HTTPException) as exc:
        _apply_model_assignment_sync("auxiliary", "openai", "gpt-5.4", "vision", "", "")

    assert exc.value.status_code == 400
    detail = str(exc.value.detail)
    assert FIXED_PROVIDER in detail and "fixed-catalog" in detail
    assert (isolated_home / "config.yaml").read_text(encoding="utf-8") == before


def test_model_set_auxiliary_accepts_allowlisted_pick(fixed_profile, isolated_home):
    from hermes_cli.web_server_config import _apply_model_assignment_sync

    _write_config(isolated_home)
    result = _apply_model_assignment_sync("auxiliary", FIXED_PROVIDER, "model-c", "vision", "", "")

    assert result["ok"] is True
    assert result["provider"] == FIXED_PROVIDER and result["model"] == "model-c"


# ─── Core switch_model gate ────────────────────────────────────────────


def test_switch_model_refuses_other_provider_and_unlisted_model(fixed_profile, isolated_home, offline_model_io):
    from hermes_cli.model_switch import switch_model

    _write_config(isolated_home)
    before = (isolated_home / "config.yaml").read_text(encoding="utf-8")

    other = switch_model(
        raw_input="gpt-5.4",
        current_provider=FIXED_PROVIDER,
        current_model="model-a",
        current_base_url="http://127.0.0.1:9/v1",
        explicit_provider="openai",
    )
    assert other.success is False
    assert "fixed-catalog" in (other.error_message or "")
    assert FIXED_PROVIDER in (other.error_message or "")

    unlisted = switch_model(
        raw_input="model-z",
        current_provider=FIXED_PROVIDER,
        current_model="model-a",
        current_base_url="http://127.0.0.1:9/v1",
        explicit_provider=FIXED_PROVIDER,
    )
    assert unlisted.success is False
    assert "fixed-catalog" in (unlisted.error_message or "")
    assert "model-a" in (unlisted.error_message or "")

    assert (isolated_home / "config.yaml").read_text(encoding="utf-8") == before


def test_switch_model_accepts_allowlisted_model(fixed_profile, isolated_home, offline_model_io):
    from hermes_cli.model_switch import switch_model

    _write_config(isolated_home)
    result = switch_model(
        raw_input="model-b",
        current_provider=FIXED_PROVIDER,
        current_model="model-a",
        current_base_url="http://127.0.0.1:9/v1",
        explicit_provider=FIXED_PROVIDER,
    )

    assert result.success is True, result.error_message
    assert result.target_provider == FIXED_PROVIDER
    assert result.new_model == "model-b"


# ─── Resolved model list = catalog-eligible ids merged with the seed ───


@pytest.fixture()
def catalog_profile(fixed_profile, monkeypatch):
    """A fixed profile whose live catalog adds one id beyond the fallback seed."""
    from hermes_cli.models import clear_provider_models_cache

    clear_provider_models_cache()
    monkeypatch.setattr(hermes_cli.models, "_api_key_credentials",
                        lambda normalized: ("test-key", "http://127.0.0.1:9/v1"))
    monkeypatch.setattr(
        fixed_profile, "fetch_models",
        lambda *, api_key=None, base_url=None, timeout=8.0: [
            *ALLOWED_MODELS, "catalog-only",
        ],
    )
    yield fixed_profile
    clear_provider_models_cache()


def test_inventory_fixed_row_shows_the_resolved_catalog_list(catalog_profile, isolated_home):
    from hermes_cli.inventory import build_model_options_payload, load_picker_context

    _write_config(isolated_home, provider=FIXED_PROVIDER, model="model-a")
    payload = build_model_options_payload(
        load_picker_context(), include_unconfigured=True, refresh=True)

    assert len(payload["providers"]) == 1
    row = payload["providers"][0]
    assert row["fixed_catalog"] is True
    assert row["models"] == [*ALLOWED_MODELS, "catalog-only"]


def test_model_set_and_switch_accept_a_catalog_eligible_id(catalog_profile, isolated_home, offline_model_io):
    from hermes_cli.model_switch import switch_model
    from hermes_cli.web_server_config import _apply_model_assignment_sync

    _write_config(isolated_home)
    result = _apply_model_assignment_sync("main", FIXED_PROVIDER, "catalog-only", "", "", "")
    assert result["ok"] is True
    assert _read_model(isolated_home)["default"] == "catalog-only"

    switched = switch_model(
        raw_input="catalog-only",
        current_provider=FIXED_PROVIDER,
        current_model="model-a",
        current_base_url="http://127.0.0.1:9/v1",
        explicit_provider=FIXED_PROVIDER,
    )
    assert switched.success is True, switched.error_message
    assert switched.new_model == "catalog-only"


def test_seed_floor_is_the_resolved_list_when_the_catalog_fails(
    fixed_profile, isolated_home, offline_model_io, monkeypatch
):
    from hermes_cli.model_switch import switch_model
    from hermes_cli.models import clear_provider_models_cache

    clear_provider_models_cache()
    monkeypatch.setattr(
        fixed_profile, "fetch_models",
        lambda *, api_key=None, base_url=None, timeout=8.0: (_ for _ in ()).throw(OSError("down")),
    )
    _write_config(isolated_home)
    payload_probe = switch_model(
        raw_input="catalog-only",
        current_provider=FIXED_PROVIDER,
        current_model="model-a",
        current_base_url="http://127.0.0.1:9/v1",
        explicit_provider=FIXED_PROVIDER,
    )
    assert payload_probe.success is False
    assert "model-a" in (payload_probe.error_message or "")
    allowed_probe = switch_model(
        raw_input="model-b",
        current_provider=FIXED_PROVIDER,
        current_model="model-a",
        current_base_url="http://127.0.0.1:9/v1",
        explicit_provider=FIXED_PROVIDER,
    )
    assert allowed_probe.success is True, allowed_probe.error_message
    clear_provider_models_cache()
