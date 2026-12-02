import json
import threading
from pathlib import Path
from typing import Callable, Optional

import numpy as np
from pymongo import MongoClient
from pymongo.errors import PyMongoError

SEED_FILE = Path(__file__).resolve().parent / "seed_data.json"
DB_NAME = "resolvex_db"
COLLECTION_NAME = "historical_tickets"
EMBEDDING_DIMENSIONS = 384


def vector_index_definition() -> dict:
    return {
        "fields": [
            {
                "type": "vector",
                "path": "embedding",
                "numDimensions": EMBEDDING_DIMENSIONS,
                "similarity": "cosine",
            }
        ]
    }


def load_seed_tickets(path: Path = SEED_FILE) -> list[dict]:
    with open(path, "r", encoding="utf-8") as f:
        records = json.load(f)
    return [
        {
            "id": rec["ticket_id"],
            "error_text": rec["error_log"],
            "root_cause": rec.get("root_cause") or f"{rec['issue_title']} ({rec['system_component']})",
            "resolution": rec["historical_resolution"],
            "time_saved": rec.get("time_saved", "30 mins"),
        }
        for rec in records
    ]


def connect_mongo(uri: Optional[str], timeout_ms: int = 5000):
    """Returns (collection, error). Never raises, so the API can start without Atlas."""
    if not uri:
        return None, "MONGO_URI is not set"
    try:
        client = MongoClient(uri, serverSelectionTimeoutMS=timeout_ms)
        client.admin.command("ping")
        return client[DB_NAME][COLLECTION_NAME], None
    except PyMongoError as e:
        return None, f"{type(e).__name__}: {e}"


class KnowledgeBase:
    """Historical ticket store backed by MongoDB Atlas Vector Search, with an
    in-memory cosine-similarity fallback seeded from seed_data.json."""

    def __init__(self, collection, embed: Callable[[str], list[float]], index_name: str):
        self.collection = collection
        self.embed = embed
        self.index_name = index_name
        self.last_error: Optional[str] = None
        self._lock = threading.Lock()
        self._local: list[dict] = []
        for ticket in load_seed_tickets():
            self._local.append({**ticket, "embedding": embed(ticket["error_text"])})

    @property
    def backend(self) -> str:
        return "mongodb" if self.collection is not None else "local"

    def search(self, query_vector: list[float]) -> tuple[Optional[dict], float]:
        if self.collection is not None:
            try:
                return self._search_mongo(query_vector)
            except PyMongoError as e:
                self.last_error = f"{type(e).__name__}: {e}"
                print(f"Vector Search Warning (falling back to local KB): {self.last_error}")
        return self._search_local(query_vector)

    def _search_mongo(self, query_vector: list[float]) -> tuple[Optional[dict], float]:
        pipeline = [
            {
                "$vectorSearch": {
                    "index": self.index_name,
                    "path": "embedding",
                    "queryVector": query_vector,
                    "numCandidates": 100,
                    "limit": 1,
                }
            },
            {
                "$project": {
                    "_id": 0, "id": 1, "root_cause": 1, "resolution": 1, "time_saved": 1,
                    "score": {"$meta": "vectorSearchScore"},
                }
            },
        ]
        results = list(self.collection.aggregate(pipeline))
        if not results:
            return None, 0.0
        return results[0], float(results[0].get("score", 0.0))

    def _search_local(self, query_vector: list[float]) -> tuple[Optional[dict], float]:
        with self._lock:
            tickets = list(self._local)
        if not tickets:
            return None, 0.0
        query = np.asarray(query_vector, dtype=float)
        matrix = np.asarray([t["embedding"] for t in tickets], dtype=float)
        cosines = matrix @ query / (np.linalg.norm(matrix, axis=1) * np.linalg.norm(query))
        best = int(np.argmax(cosines))
        # Same scale as Atlas vectorSearchScore for cosine similarity: (1 + cos) / 2
        return tickets[best], float((1 + cosines[best]) / 2)

    def add(self, ticket: dict) -> str:
        """Stores a learned ticket; returns where it was persisted."""
        if self.collection is not None:
            try:
                self.collection.insert_one(dict(ticket))
                return "mongodb"
            except PyMongoError as e:
                self.last_error = f"{type(e).__name__}: {e}"
                print(f"MongoDB insert failed (storing locally): {self.last_error}")
        with self._lock:
            self._local.append(ticket)
        return "local"
