"""FastAPI router for TorchCode's living human character gacha (/api/cards/*)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from api.cards import CardsStore


class MarketClaimRequest(BaseModel):
    kind: Literal["offer", "ticket", "base", "milestone", "daily", "weekend", "all"]
    index: int | None = None


class OpenPackRequest(BaseModel):
    pack_key: str = Field(min_length=1, max_length=40)
    count: int = Field(default=1, ge=1, le=10)


class PullBannerRequest(BaseModel):
    banner: Literal["limited", "rerun"]
    count: Literal[1, 10] = 1


class RerunTargetRequest(BaseModel):
    entity_id: str = Field(default="", max_length=80)


class StarUpRequest(BaseModel):
    card_key: str = Field(min_length=1, max_length=120)


class CollectionCardPatchRequest(BaseModel):
    favorite: bool | None = None
    active_skin: Literal["classic", "relic"] | None = None
    active_stage: int | None = Field(default=None, ge=0, le=2)


class StardustExchangeRequest(BaseModel):
    tickets: int = Field(default=1, ge=1, le=50)


class ArchiveImportRequest(BaseModel):
    archive: dict[str, Any]


class PersonaLoreImportRequest(BaseModel):
    characters: list[dict[str, Any]]


class TowerRunRecordRequest(BaseModel):
    floor_reached: int = Field(ge=1, le=9999)
    loop_reached: int = Field(default=0, ge=0, le=999)
    squad: list[dict[str, Any]] = Field(default_factory=list)
    relics_count: int = Field(default=0, ge=0, le=200)
    turns_played: int = Field(default=0, ge=0, le=9999)


def create_cards_router(workspace_getter: Callable) -> APIRouter:
    router = APIRouter(prefix="/api/cards", tags=["cards"])

    @lru_cache(maxsize=64)
    def store_for_path(db_path_str: str) -> CardsStore:
        return CardsStore(Path(db_path_str))

    def cards_store() -> CardsStore:
        library = workspace_getter()
        return store_for_path(str(library.path))

    @router.get("/state")
    def get_cards_state():
        return cards_store().get_state()

    @router.get("/badge")
    def get_cards_badge():
        return cards_store().get_badge_summary()

    @router.post("/market/claim")
    def claim_market(request: MarketClaimRequest):
        try:
            return cards_store().claim_market(request.kind, request.index)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/open-pack")
    def open_pack(request: OpenPackRequest):
        try:
            return cards_store().open_pack(request.pack_key, request.count)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/pull")
    def pull_banner(request: PullBannerRequest):
        try:
            return cards_store().pull_banner(request.banner, request.count)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/rerun-target")
    def set_rerun_target(request: RerunTargetRequest):
        try:
            return cards_store().set_rerun_target(request.entity_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/star-up")
    def star_up(request: StarUpRequest):
        try:
            return cards_store().star_up(request.card_key)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.patch("/collection/{card_key}")
    def patch_collection_card(card_key: str, request: CollectionCardPatchRequest):
        try:
            return cards_store().update_collection_card(
                card_key,
                favorite=request.favorite,
                active_skin=request.active_skin,
                active_stage=request.active_stage,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/exchange-stardust")
    def exchange_stardust(request: StardustExchangeRequest):
        try:
            return cards_store().exchange_stardust(request.tickets)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/archive/export")
    def export_archive():
        return cards_store().export_archive()

    @router.post("/archive/import")
    def import_archive(request: ArchiveImportRequest):
        try:
            return cards_store().import_archive(request.archive)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/archive/reset")
    def reset_archive():
        return cards_store().reset_archive()

    @router.post("/catalog/import-lore")
    def import_persona_lore(request: PersonaLoreImportRequest):
        try:
            return cards_store().import_persona_lore_overrides({"characters": request.characters})
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/tower/record")
    def record_tower_run(request: TowerRunRecordRequest):
        return cards_store().record_tower_run(
            floor_reached=request.floor_reached,
            loop_reached=request.loop_reached,
            squad=request.squad,
            relics_count=request.relics_count,
            turns_played=request.turns_played,
        )

    @router.post("/champions/level-up")
    @router.post("/ur/level-up")
    def level_up_champion(request: StarUpRequest):
        try:
            return cards_store().level_up_champion(request.card_key)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return router
