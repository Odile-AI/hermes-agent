"""Fixed-catalog provider gate.

A registered :class:`providers.base.ProviderProfile` with ``fixed_catalog=True`` declares the
provider's catalog closed: pickers offer only its ``fallback_models``, and model assignment or
switching refuses any other provider or model id. Every surface (shared inventory, model
switching, dashboard assignment, config saves) shares these helpers so the rule never hardcodes a
provider name.
"""

from __future__ import annotations

from typing import Any


def _lookup_profile(provider: str):
    """Look up an already-registered profile without a config-miss custom-provider scan."""
    import providers

    flag = getattr(providers, "_LOOKUP_NO_CONFIG_MISS", None)
    if flag is None:
        return providers.get_provider_profile(provider)
    token = flag.set(True)
    try:
        return providers.get_provider_profile(provider)
    finally:
        flag.reset(token)


def fixed_catalog_profile(provider: str | None):
    """Return the registered profile for *provider* (name or alias) when it is fixed-catalog."""
    raw = str(provider or "").strip()
    if not raw:
        return None
    seen: set[str] = set()
    for candidate in (raw, raw.lower()):
        if candidate in seen:
            continue
        seen.add(candidate)
        profile = _lookup_profile(candidate)
        if profile is not None:
            return profile if bool(getattr(profile, "fixed_catalog", False)) else None
    return None


def fixed_catalog_profile_for_config(cfg: Any):
    """The fixed-catalog profile of *cfg*'s active main provider, if any."""
    model_cfg = cfg.get("model") if isinstance(cfg, dict) else None
    if not isinstance(model_cfg, dict):
        return None
    return fixed_catalog_profile(model_cfg.get("provider"))


def active_fixed_catalog_profile(provider: str | None = None):
    """The fixed-catalog profile for *provider*, falling back to the configured active provider."""
    profile = fixed_catalog_profile(provider)
    if profile is not None:
        return profile
    try:
        from hermes_cli.config import load_config

        return fixed_catalog_profile_for_config(load_config())
    except Exception:
        return None


def fixed_catalog_models(profile: Any) -> tuple[str, ...]:
    """Allowed model ids declared by a fixed-catalog profile (its ``fallback_models``)."""
    models: list[str] = []
    for model in (getattr(profile, "fallback_models", ()) or ()):
        model_id = str(model).strip()
        if model_id and model_id not in models:
            models.append(model_id)
    return tuple(models)


def resolved_catalog_models(profile: Any, *, refresh: bool = False, non_blocking: bool = False) -> tuple[str, ...]:
    """The provider's resolved model list: catalog-eligible ids merged with the seed.

    The picker row and the fixed-catalog gate read the same list. Hermes's own provider-catalog
    path (``cached_provider_model_ids``) calls ``profile.fetch_models()`` and merges it with the
    profile's ``fallback_models`` (the seed); when live listing is unavailable or empty the seed
    is the floor. Never a hard-coded provider list and never ``fallback_models`` alone when the
    catalog answers.
    """
    fallback = fixed_catalog_models(profile)
    name = str(getattr(profile, "name", "") or "").strip()
    live: list[str] = []
    if name and bool(getattr(profile, "supports_model_listing", False)):
        try:
            from hermes_cli.models import cached_provider_model_ids

            live = [str(model).strip() for model in cached_provider_model_ids(
                name, force_refresh=refresh, non_blocking=non_blocking)]
        except Exception:
            live = []
    merged: list[str] = []
    for model_id in (*fallback, *live):
        if model_id and model_id not in merged:
            merged.append(model_id)
    return tuple(merged)


def provider_matches_fixed_catalog(profile: Any, provider: str | None) -> bool:
    """Whether *provider* (canonical id, alias, or a name resolving to the profile) is the fixed one."""
    raw = str(provider or "").strip()
    if not raw:
        return False
    name = str(getattr(profile, "name", "") or "").strip().lower()
    if not name:
        return False
    if raw.lower() == name:
        return True
    aliases = {str(a).strip().lower() for a in (getattr(profile, "aliases", ()) or ())}
    if raw.lower() in aliases:
        return True
    for candidate in (raw, raw.lower()):
        resolved = _lookup_profile(candidate)
        if resolved is not None and str(getattr(resolved, "name", "") or "").strip().lower() == name:
            return True
    return False


def fixed_catalog_refusal(profile: Any, *, provider: str = "", model: str = "",
                          allowed_models: tuple[str, ...] | list[str] | None = None) -> str | None:
    """Return ``None`` when the provider/model pick is allowed, else a clear refusal message.

    The allowed model set is the provider's **resolved model list** (catalog-eligible ids merged
    with the seed, the same list the picker row renders); pass it in when the caller already
    resolved it.
    """
    name = str(getattr(profile, "name", "") or "").strip()
    allowed_models = tuple(allowed_models) if allowed_models is not None else resolved_catalog_models(profile)
    allowed = ", ".join(allowed_models) if allowed_models else "(none)"
    provider_ok = provider_matches_fixed_catalog(profile, provider)
    model_ok = str(model or "").strip() in allowed_models
    if provider_ok and model_ok:
        return None
    offending: list[str] = []
    if not provider_ok:
        offending.append(f"provider '{str(provider or '').strip()}'")
    if not model_ok:
        offending.append(f"model '{str(model or '').strip()}'")
    detail = " and ".join(offending) or "selection"
    return (
        f"Provider '{name}' is fixed-catalog; cannot use {detail}. "
        f"Allowed provider: {name}. Allowed models: {allowed}."
    )
