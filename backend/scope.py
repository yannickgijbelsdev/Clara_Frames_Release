"""What a request may reach inside an account.

An account has customers, and a customer has projects ("workspaces" in the database). Somebody who works
for one customer may only see the projects of that customer. That rule is kept here, between the endpoints
and the database, so an endpoint can't forget it. A collection that is not in the lists below is refused
for these people until somebody decides where it belongs.
"""
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Optional

from fastapi import HTTPException

# Everything in these belongs to one project (workspace_id).
PROJECT = {"scenes", "pancartes", "now_playing", "flows", "shows", "screens", "screen_templates", "sources", "streams",
           "forms", "submissions", "overlays", "fonts", "media", "cloud_streams", "sound_presets", "large_uploads"}
# Computers, Stream Decks and connections. customer_id None: of the account itself.
EQUIPMENT = {"studio_live", "studio_inputs", "studio_cues", "studio_pictures", "streamdeck_devices", "cloud_clara"}
# The endpoints that use these look at the person, or at a show or screen that was already checked.
FREE = {"users", "locks", "rate_limits", "revoked_tokens", "studio_keys", "streamdeck_keys", "clara_sync", "clara_sync_files", "clara_keys", "clara_programs", "show_cues", "show_orders", "tvs"}


@dataclass(frozen=True)
class Scope:
    customer: Optional[str] = None
    projects: Optional[tuple] = None   # None: every project of the account
    own_equipment: bool = False        # only the equipment of `customer`, also when that is nobody

    @property
    def limited(self) -> bool:
        return self.projects is not None


_scope: ContextVar[Scope] = ContextVar("scope", default=Scope())


def enter(scope: Scope):
    _scope.set(scope)


def here() -> Scope:
    return _scope.get()


def refuse():
    raise HTTPException(status_code=404, detail="Project not found")


def _and(q: Optional[dict], key: str, value) -> dict:
    q = q or {}
    if key in q and q[key] == value:
        return q
    return {"$and": [q, {key: value}]} if key in q else {**q, key: value}


class Collection:
    def __init__(self, real, name: str, scope: Scope):
        self._real, self._name, self._scope = real, name, scope

    def _only(self, q: Optional[dict]) -> dict:
        s = self._scope
        if self._name in EQUIPMENT:
            return _and(q, "customer_id", s.customer)
        if self._name == "customers":
            return _and(q, "id", s.customer)
        return _and(q, "id" if self._name == "workspaces" else "workspace_id", {"$in": list(s.projects)})

    def _check(self, change: dict):
        """Nothing moves to a project of somebody else."""
        for part in change.values():
            if isinstance(part, dict) and "workspace_id" in part and part["workspace_id"] not in self._scope.projects:
                refuse()

    def find(self, q=None, *a, **k):
        return self._real.find(self._only(q), *a, **k)

    def find_one(self, q=None, *a, **k):
        return self._real.find_one(self._only(q), *a, **k)

    def count_documents(self, q, *a, **k):
        return self._real.count_documents(self._only(q), *a, **k)

    def delete_one(self, q, *a, **k):
        return self._real.delete_one(self._only(q), *a, **k)

    def delete_many(self, q, *a, **k):
        return self._real.delete_many(self._only(q), *a, **k)

    def _change(self, method: str, q, change, a, k):
        if self._name in PROJECT:
            self._check(change)
        return getattr(self._real, method)(self._only(q), change, *a, **k)

    def update_one(self, q, change, *a, **k):
        return self._change("update_one", q, change, a, k)

    def update_many(self, q, change, *a, **k):
        return self._change("update_many", q, change, a, k)

    def find_one_and_update(self, q, change, *a, **k):
        return self._change("find_one_and_update", q, change, a, k)

    def insert_one(self, doc, *a, **k):
        if self._name in EQUIPMENT:
            doc["customer_id"] = self._scope.customer
        elif self._name not in PROJECT or doc.get("workspace_id") not in self._scope.projects:
            refuse()
        return self._real.insert_one(doc, *a, **k)


class Database:
    """The database as the request that is going on may see it."""
    def __init__(self, real):
        self._real = real

    def __getitem__(self, name: str):
        s, real = here(), self._real[name]
        if name in FREE or not (s.limited or (s.own_equipment and name in EQUIPMENT)):
            return real
        if name not in PROJECT | EQUIPMENT | {"workspaces", "customers"}:
            raise RuntimeError(f"Say in scope.py who may see {name}")
        return Collection(real, name, s)

    def __getattr__(self, name: str):
        if name == "list_collection_names":  # only the tests use it
            return self._real.list_collection_names
        if name.startswith("_"):
            raise AttributeError(name)
        return self[name]
