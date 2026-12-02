"""Which outside services an erasure asks, by what this deployment runs."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.conf import settings

from ludamus.links.db.django.transaction import DjangoTransaction
from ludamus.links.encryption import JwtSigner
from ludamus.links.erasure import Auth0UserEraser, NotInUse, PostHogPersonEraser
from ludamus.links.parley_worker import ParleyWorkerClient
from ludamus.mills.erasure import AccountErasureService

if TYPE_CHECKING:
    from ludamus.inits.services import Services
    from ludamus.pacts.erasure import (
        AccountErasureRepositoryProtocol,
        AnalyticsErasureProtocol,
        ChatErasureProtocol,
        SignInErasureProtocol,
    )


def chat_erasure() -> ChatErasureProtocol:
    agent_host: str = settings.PARLEY_AGENT_HOST
    return ParleyWorkerClient(agent_host) if agent_host else NotInUse()


def analytics_erasure() -> AnalyticsErasureProtocol:
    api_key: str = settings.POSTHOG_API_KEY
    app_host: str = settings.POSTHOG_APP_HOST
    project_id: str = settings.POSTHOG_PROJECT_ID
    personal_api_key: str = settings.POSTHOG_PERSONAL_API_KEY
    if not api_key:
        return NotInUse()
    return PostHogPersonEraser(
        app_host=app_host, project_id=project_id, personal_api_key=personal_api_key
    )


def sign_in_erasure() -> SignInErasureProtocol:
    domain: str = settings.AUTH0_DOMAIN
    client_id: str = settings.AUTH0_MANAGEMENT_CLIENT_ID
    client_secret: str = settings.AUTH0_MANAGEMENT_CLIENT_SECRET
    if not domain:
        return NotInUse()
    return Auth0UserEraser(
        domain=domain, client_id=client_id, client_secret=client_secret
    )


def build_account_erasure(
    services: Services, repository: AccountErasureRepositoryProtocol
) -> AccountErasureService:
    signing_private_key: str = settings.PARLEY_SIGNING_PRIVATE_KEY
    return AccountErasureService(
        transaction=DjangoTransaction(),
        repository=repository,
        revocations=services.parley_revocations,
        signer=JwtSigner(signing_private_key),
        chat=chat_erasure(),
        analytics=analytics_erasure(),
        sign_in=sign_in_erasure(),
        owned_chats=[services.parley_party_chats, services.parley_encounter_chats],
    )
