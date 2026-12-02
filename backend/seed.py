"""Seeds MongoDB Atlas with historical tickets from seed_data.json and ensures the
Atlas Vector Search index used by /api/analyze exists.

Usage: python seed.py
"""
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from pymongo.errors import PyMongoError
from pymongo.operations import SearchIndexModel
from sentence_transformers import SentenceTransformer

from knowledge_base import connect_mongo, load_seed_tickets, vector_index_definition

load_dotenv(Path(__file__).resolve().parent / ".env")


def main() -> int:
    collection, error = connect_mongo(os.getenv("MONGO_URI"), timeout_ms=10000)
    if error:
        print(f"Cannot connect to MongoDB: {error}")
        return 1

    model = SentenceTransformer("all-MiniLM-L6-v2")
    tickets = load_seed_tickets()
    for ticket in tickets:
        ticket["embedding"] = model.encode(ticket["error_text"], normalize_embeddings=True).tolist()
        collection.replace_one({"id": ticket["id"]}, ticket, upsert=True)
    print(f"Upserted {len(tickets)} historical tickets into {collection.full_name}")

    index_name = os.getenv("VECTOR_INDEX_NAME", "default")
    try:
        existing = {idx["name"] for idx in collection.list_search_indexes()}
        if index_name in existing:
            print(f"Vector search index '{index_name}' already exists")
        else:
            collection.create_search_index(
                SearchIndexModel(definition=vector_index_definition(), name=index_name, type="vectorSearch")
            )
            print(f"Created vector search index '{index_name}' (Atlas needs ~1 minute to build it)")
    except PyMongoError as e:
        print(f"Could not create the search index automatically: {e}")
        print(f"Create it in the Atlas UI as a 'Vector Search' index named '{index_name}' with:")
        print(vector_index_definition())
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
