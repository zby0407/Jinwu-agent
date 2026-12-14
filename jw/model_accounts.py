"""Custom OpenAI accounts, including the original environment-backed slot."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from jw.config.settings import JWConfig

CUSTOM = "custom-openai"


class AccountError(ValueError):
    pass


def is_named(provider: str) -> bool:
    return isinstance(provider, str) and bool(
        re.fullmatch(r"custom-openai-[0-9a-f]{32}", provider)
    )


def is_scoped_model(model: str) -> bool:
    return bool(re.fullmatch(r"[^/\s]+(?:/[^/\s]+)+", model))


def endpoint(value: str, api_key: str) -> str:
    if api_key and api_key in value:
        raise AccountError("请勿在接口地址中填写密钥。")
    try:
        parts = urlsplit(value)
        if (
            parts.scheme in {"http", "https"}
            and parts.hostname
            and parts.username is None
            and not parts.query
            and not parts.fragment
            and "\\" not in value
            and not any(c.isspace() for c in value)
            and parts.port != 0
        ):
            return value.rstrip("/")
    except ValueError:
        pass
    raise AccountError(
        "Base URL 必须是有效的 HTTP(S) 地址，不能包含凭据、查询参数或片段。"
    )


@dataclass(frozen=True)
class Account:
    id: str
    name: str
    model: str
    base_url: str
    api_key: str = field(repr=False)

    @property
    def env_key(self) -> str:
        if self.id == CUSTOM:
            return "JW_CUSTOM_OPENAI_API_KEY"
        return "JW_CUSTOM_OPENAI_API_KEY_" + self.id.removeprefix(CUSTOM + "-").upper()

    def public(self) -> dict[str, str]:
        return {
            "id": self.id,
            "name": self.name,
            "model": self.model,
            "baseUrl": self.base_url,
        }


def accounts(config: JWConfig) -> dict[str, Account]:
    result = {}
    if config.custom_openai_api_key and config.custom_openai_base_url:
        try:
            base_url = endpoint(
                config.custom_openai_base_url, config.custom_openai_api_key
            )
        except AccountError:
            # A malformed legacy address must not disable the other accounts.
            pass
        else:
            result[CUSTOM] = Account(
                CUSTOM,
                config.custom_openai_name or "主账号",
                config.model
                if config.provider == CUSTOM
                else config.custom_openai_model,
                base_url,
                config.custom_openai_api_key,
            )
    if not isinstance(config.custom_openai_accounts, dict):
        return result
    for key, item in config.custom_openai_accounts.items():
        if (
            not is_named(key)
            or not isinstance(item, dict)
            or not all(
                isinstance(item.get(k), str) and item[k].strip()
                for k in ("name", "model", "api_key", "base_url")
            )
        ):
            continue
        try:
            base_url = endpoint(item["base_url"], item["api_key"])
        except AccountError:
            continue
        result[key] = Account(
            key, item["name"], item["model"], base_url, item["api_key"]
        )
    return result


def require_account(config: JWConfig, provider: str) -> Account:
    account = accounts(config).get(provider)
    if not account:
        raise AccountError("模型账号不可用，请检查模型与 API 配置。")
    return account
