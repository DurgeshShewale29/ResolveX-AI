# ⚡ ResolveX AI - Enterprise AIOps Command Center

An autonomous, AI-driven Level-1 IT Operations agent built to predict incidents, instantly identify root causes via semantic search, and execute remediation scripts under strict Human-in-the-Loop (HITL) governance.

## 🚀 The Core Innovation
Traditional IT support is heavily reactive, relying on manual ticket triage which causes high Mean Time To Resolution (MTTR). **ResolveX AI** utilizes Retrieval-Augmented Generation (RAG) to instantly convert incoming system errors into vector embeddings, matching them against historical IT logs to provide L1/L2 engineers with immediate, mathematically proven remediation strategies.

## 🛠️ Tech Stack
* **Frontend:** React, Vite, Tailwind CSS v4 (Decoupled, state-driven dashboard)
* **Backend:** Python, FastAPI, Uvicorn
* **Embeddings:** `sentence-transformers` (`all-MiniLM-L6-v2`), computed locally
* **Memory:** MongoDB Atlas Vector Search (falls back to an in-memory knowledge base seeded from `backend/seed_data.json` when Atlas is unreachable)
* **Reasoning:** Groq (`openai/gpt-oss-20b` by default; set `GROQ_MODEL` to change it)

## 🔒 Human-in-the-Loop
The AI acts as an advisory copilot: every recommended fix must be explicitly approved (or rejected and replaced) by an engineer in the dashboard before it is forwarded for execution. Authentication is not implemented yet, so run the dashboard only on trusted networks.

## ⚡ Quick Start

**1. Configure credentials**

Copy `backend/.env.example` to `backend/.env` and fill in `MONGO_URI` and `GROQ_API_KEY`.

**2. Start the AI Engine (Backend)**
```bash
cd backend
python -m venv venv
source venv/bin/activate  # On Windows: .\venv\Scripts\activate
pip install -r requirements.txt
python seed.py            # one-time: loads seed_data.json into Atlas and creates the vector index
python main.py
```
Check `http://localhost:8000/api/health` to see whether MongoDB and Groq are connected.

**3. Start the Dashboard (Frontend)**
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Set `VITE_API_URL` in `frontend/.env` if the backend is not on `http://localhost:8000`.

**4. Send a test incident**
```bash
curl -X POST http://localhost:8000/api/ingest -H "Content-Type: application/json" \
  -d '{"title":"Database Connection Timeout","error_log":"OperationalError: FATAL: remaining connection slots are reserved for non-replication superuser connections","severity":"Critical"}'
```

## 📡 API
| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Connection status of MongoDB, Groq, and the knowledge base |
| POST | `/api/ingest` | Ingest a new incident from telemetry |
| GET | `/api/incidents` | Active incidents |
| GET | `/api/incidents/resolved` | Resolved incidents (audit trail) |
| POST | `/api/analyze` | Vector search + LLM root-cause analysis (`503` if neither is available) |
| POST | `/api/incidents/{id}/resolve` | Approve and forward the fix |
| PUT | `/api/incidents/{id}/rollback` | Re-open a resolved incident |
| POST | `/api/incidents/{id}/override` | Store an engineer's fix in the knowledge base and resolve |
