"""An explicit vision provider never falls back to the auto vision aggregator order.

Guard for Odile card t_931413f9 (ADR-013 §6.2): ``_resolve_call_client(task="vision")``
must not call ``resolve_vision_provider_client(provider="auto")`` when the configured
vision provider yields no client. With ``OPENROUTER_API_KEY`` set and the pinned
provider unavailable, the old branch silently routed the image to OpenRouter in
clear. The explicit provider now consults only
``auxiliary.vision.fallback_chain`` and raises ``AuxiliaryClientUnavailable``;
``provider: auto`` still walks the aggregator order.
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile

import pytest


@pytest.fixture
def isolated_home(monkeypatch):
    """Temp HERMES_HOME with a clean credential environment."""
    test_home = tempfile.mkdtemp(prefix="hermes_test_vision_guard_")
    hermes_home = os.path.join(test_home, ".hermes")
    os.makedirs(hermes_home)
    monkeypatch.setenv("HERMES_HOME", hermes_home)
    for key in list(os.environ.keys()):
        if key.endswith("_API_KEY") or key.endswith("_TOKEN"):
            monkeypatch.delenv(key, raising=False)
    yield hermes_home
    shutil.rmtree(test_home, ignore_errors=True)


def _write_config(home: str, text: str) -> None:
    with open(os.path.join(home, "config.yaml"), "w", encoding="utf-8") as handle:
        handle.write(text)


_RELOAD_PREFIXES = ("agent.auxiliary_client", "agent.image_routing",
                    "tools.vision_tools", "hermes_cli.config")


def _drop_reload_targets():
    for name in list(sys.modules.keys()):
        if name.startswith(_RELOAD_PREFIXES):
            del sys.modules[name]


@pytest.fixture(autouse=True)
def _module_isolation():
    saved = {name: mod for name, mod in sys.modules.items()
             if name.startswith(_RELOAD_PREFIXES)}
    yield
    _drop_reload_targets()
    sys.modules.update(saved)


def _fresh_modules():
    _drop_reload_targets()


def _call(*, async_mode: bool = False, provider=None):
    """Drive the real resolve → _resolve_call_client path for one vision call."""
    from agent.auxiliary_client import _resolve_call_client, _resolve_task_provider_model
    resolved_provider, resolved_model, resolved_base_url, resolved_api_key, resolved_api_mode = (
        _resolve_task_provider_model("vision", provider)
    )
    return _resolve_call_client(
        "vision", provider=provider, model=None, base_url=None, api_key=None,
        resolved_provider=resolved_provider, resolved_model=resolved_model,
        resolved_base_url=resolved_base_url, resolved_api_key=resolved_api_key,
        resolved_api_mode=resolved_api_mode, main_runtime=None, async_mode=async_mode,
    )


_PINNED_VISION = """
auxiliary:
  vision:
    provider: near-e2ee
    model: Qwen/Qwen3-VL-30B-A3B-Instruct
"""


@pytest.mark.parametrize("async_mode", [False, True])
def test_explicit_unavailable_vision_provider_raises_and_never_walks_auto(
        isolated_home, monkeypatch, async_mode):
    """near-e2ee absent + OPENROUTER_API_KEY set: raise, build no OpenRouter client."""
    _write_config(isolated_home, _PINNED_VISION)
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-v1-test-guard")
    monkeypatch.setenv("DEEPINFRA_API_KEY", "di-test-guard")
    _fresh_modules()

    from agent import auxiliary_client as aux

    walked = []
    real_strict = aux._resolve_strict_vision_backend

    def spy_strict(provider, model=None):
        walked.append(provider)
        return real_strict(provider, model)

    built = []
    real_create = aux._create_openai_client

    def spy_create(**kwargs):
        built.append(kwargs.get("base_url"))
        return real_create(**kwargs)

    monkeypatch.setattr(aux, "_resolve_strict_vision_backend", spy_strict)
    monkeypatch.setattr(aux, "_create_openai_client", spy_create)

    with pytest.raises(aux.AuxiliaryClientUnavailable) as raised:
        _call(async_mode=async_mode)

    assert "near-e2ee" in str(raised.value)
    assert walked == [], f"auto vision backend consulted for an explicit provider: {walked}"
    assert built == [], f"a vision client was built for an unavailable explicit provider: {built}"


def test_provider_auto_still_walks_the_vision_aggregator_order(isolated_home, monkeypatch):
    """``auxiliary.vision.provider: auto`` keeps the documented auto walk."""
    _write_config(isolated_home, """
auxiliary:
  vision:
    provider: auto
""")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-v1-test-guard")
    _fresh_modules()

    from agent.auxiliary_client import _ResolvedAuxRoute
    route = _call()
    assert isinstance(route, _ResolvedAuxRoute)
    assert route.effective_provider == "openrouter"
    assert route.resolved_provider == "openrouter"
    assert route.client is not None
    assert "openrouter.ai" in str(route.client.base_url)


def test_configured_vision_fallback_chain_is_honoured(isolated_home, monkeypatch):
    """An explicit provider with no client still reaches its configured fallback_chain."""
    _write_config(isolated_home, """
auxiliary:
  vision:
    provider: near-e2ee
    model: Qwen/Qwen3-VL-30B-A3B-Instruct
    fallback_chain:
      - provider: openrouter
        model: Qwen/Qwen3-VL-30B-A3B-Instruct
""")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-v1-test-guard")
    _fresh_modules()

    route = _call()
    assert route.client is not None
    assert route.effective_provider == "fallback_chain[0](openrouter)"
    assert "openrouter.ai" in str(route.client.base_url)


def test_configured_vision_fallback_chain_wraps_async_client(isolated_home, monkeypatch):
    """The fallback client is wrapped for async_mode, as the text branch does."""
    from openai import AsyncOpenAI

    _write_config(isolated_home, """
auxiliary:
  vision:
    provider: near-e2ee
    model: Qwen/Qwen3-VL-30B-A3B-Instruct
    fallback_chain:
      - provider: openrouter
        model: Qwen/Qwen3-VL-30B-A3B-Instruct
""")
    monkeypatch.setenv("HERMES_SKIP_TRANSPORT_WRAP", "1")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-v1-test-guard")
    _fresh_modules()

    route = _call(async_mode=True)
    assert route.client is not None
    assert isinstance(route.client, AsyncOpenAI)
    assert route.effective_provider == "fallback_chain[0](openrouter)"
