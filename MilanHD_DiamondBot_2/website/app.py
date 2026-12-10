import os, json, secrets
from datetime import datetime
from pathlib import Path
from fastapi import FastAPI, Request, Form, HTTPException, Depends
from fastapi.responses import HTMLResponse, RedirectResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from dotenv import load_dotenv
from .db import connect, init_db
from .security import hash_password, verify_password, make_session, read_session

load_dotenv()
app = FastAPI(title="MilanHD DiamondBot")
init_db()
Path("website/static").mkdir(parents=True, exist_ok=True)
app.mount("/static", StaticFiles(directory="website/static"), name="static")

def current_user(request: Request):
    username = read_session(request.cookies.get("session", ""))
    if not username:
        raise HTTPException(status_code=401, detail="Bitte anmelden.")
    with connect() as c:
        row = c.execute("SELECT username, role FROM users WHERE username=?", (username,)).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Konto nicht gefunden.")
    return dict(row)

def require_bot_key(request: Request):
    expected = os.getenv("BOT_API_KEY", "")
    supplied = request.headers.get("x-bot-api-key", "")
    if not expected or not secrets.compare_digest(expected, supplied):
        raise HTTPException(status_code=403, detail="Nicht autorisiert.")

@app.on_event("startup")
def create_admin():
    username = os.getenv("ADMIN_USERNAME", "MilanHD")
    password = os.getenv("ADMIN_PASSWORD", "")
    if not password or password == "CHANGE_THIS_TO_A_STRONG_PASSWORD":
        print("WARNUNG: ADMIN_PASSWORD in .env setzen, bevor du dich anmelden kannst.")
        return
    with connect() as c:
        exists = c.execute("SELECT id FROM users WHERE username=?", (username,)).fetchone()
        if not exists:
            c.execute("INSERT INTO users(username,password_hash,role) VALUES(?,?,?)",
                      (username, hash_password(password), "admin"))
            c.commit()

@app.get("/", response_class=HTMLResponse)
def home(request: Request):
    if read_session(request.cookies.get("session", "")):
        return RedirectResponse("/dashboard", status_code=303)
    return HTMLResponse(Path("website/static/login.html").read_text(encoding="utf-8"))

@app.post("/login")
def login(username: str = Form(...), password: str = Form(...)):
    with connect() as c:
        row = c.execute("SELECT username,password_hash FROM users WHERE username=?", (username,)).fetchone()
    if not row or not verify_password(password, row["password_hash"]):
        return HTMLResponse("Anmeldung fehlgeschlagen. <a href='/'>Zurück</a>", status_code=401)
    response = RedirectResponse("/dashboard", status_code=303)
    response.set_cookie("session", make_session(username), httponly=True, samesite="lax",
                        secure=os.getenv("COOKIE_SECURE", "false").lower() == "true",
                        max_age=8*60*60)
    return response

@app.post("/logout")
def logout():
    response = RedirectResponse("/", status_code=303)
    response.delete_cookie("session")
    return response

@app.get("/dashboard", response_class=HTMLResponse)
def dashboard(user=Depends(current_user)):
    return HTMLResponse(Path("website/static/dashboard.html").read_text(encoding="utf-8"))

@app.get("/api/overview")
def overview(user=Depends(current_user)):
    with connect() as c:
        apps = c.execute("SELECT status, COUNT(*) n FROM applications GROUP BY status").fetchall()
        tickets = c.execute("SELECT status, COUNT(*) n FROM tickets GROUP BY status").fetchall()
        recent = c.execute("SELECT actor,action,detail,created_at FROM activity ORDER BY id DESC LIMIT 10").fetchall()
        latest_apps = c.execute("SELECT id,applicant_name,status,created_at FROM applications ORDER BY id DESC LIMIT 8").fetchall()
    return {"applications": [dict(x) for x in apps], "tickets": [dict(x) for x in tickets],
            "activity": [dict(x) for x in recent], "latest_applications": [dict(x) for x in latest_apps]}

@app.get("/api/applications")
def list_applications(user=Depends(current_user)):
    with connect() as c:
        rows = c.execute("SELECT * FROM applications ORDER BY id DESC").fetchall()
    return [dict(x) for x in rows]

@app.post("/api/applications")
async def create_application(request: Request):
    data = await request.json()
    name = str(data.get("applicant_name", "")).strip()[:80]
    if not name:
        raise HTTPException(400, "Name fehlt.")
    answers = data.get("answers", {})
    if not isinstance(answers, dict):
        raise HTTPException(400, "Antworten müssen ein Objekt sein.")
    encoded = json.dumps(answers, ensure_ascii=False)[:12000]
    with connect() as c:
        cur = c.execute("INSERT INTO applications(applicant_name,discord_user_id,discord_tag,answers) VALUES(?,?,?,?)",
                        (name, str(data.get("discord_user_id", ""))[:30], str(data.get("discord_tag", ""))[:100], encoded))
        app_id = cur.lastrowid
        c.execute("INSERT INTO activity(actor,action,detail) VALUES(?,?,?)",
                  ("Website", "Bewerbung eingegangen", f"#{app_id} – {name}"))
        c.commit()
    return {"ok": True, "id": app_id}

@app.post("/api/applications/{app_id}/decision")
async def decide_application(app_id: int, request: Request, user=Depends(current_user)):
    data = await request.json()
    status = data.get("status")
    if status not in ("accepted", "rejected"):
        raise HTTPException(400, "Ungültiger Status.")
    reason = str(data.get("reason", ""))[:1000]
    with connect() as c:
        row = c.execute("SELECT id FROM applications WHERE id=?", (app_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Bewerbung nicht gefunden.")
        c.execute("UPDATE applications SET status=?,reason=?,decided_by=?,decided_at=CURRENT_TIMESTAMP WHERE id=?",
                  (status, reason, user["username"], app_id))
        c.execute("INSERT INTO activity(actor,action,detail) VALUES(?,?,?)",
                  (user["username"], "Bewerbung entschieden", f"#{app_id}: {status}"))
        c.commit()
    return {"ok": True}

@app.get("/api/tickets")
def list_tickets(user=Depends(current_user)):
    with connect() as c:
        rows = c.execute("SELECT * FROM tickets ORDER BY id DESC").fetchall()
    return [dict(x) for x in rows]

@app.post("/api/tickets")
async def create_ticket(request: Request):
    data = await request.json()
    subject = str(data.get("subject", "")).strip()[:120]
    requester = str(data.get("requester", "")).strip()[:100]
    message = str(data.get("message", "")).strip()[:4000]
    if not subject or not requester or not message:
        raise HTTPException(400, "Bitte alle Ticketfelder ausfüllen.")
    with connect() as c:
        cur = c.execute("INSERT INTO tickets(subject,requester,message) VALUES(?,?,?)",
                        (subject, requester, message))
        tid = cur.lastrowid
        c.execute("INSERT INTO ticket_messages(ticket_id,author,message) VALUES(?,?,?)",
                  (tid, requester, message))
        c.execute("INSERT INTO activity(actor,action,detail) VALUES(?,?,?)",
                  (requester, "Ticket erstellt", f"#{tid} – {subject}"))
        c.commit()
    return {"ok": True, "id": tid}

@app.post("/api/bot/applications/{app_id}/decision")
async def bot_decision(app_id: int, request: Request, _=Depends(require_bot_key)):
    data = await request.json()
    status = data.get("status")
    if status not in ("accepted", "rejected"):
        raise HTTPException(400, "Ungültiger Status.")
    with connect() as c:
        row = c.execute("SELECT id FROM applications WHERE id=?", (app_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Bewerbung nicht gefunden.")
        c.execute("UPDATE applications SET status=?,reason=?,decided_by=?,decided_at=CURRENT_TIMESTAMP WHERE id=?",
                  (status, str(data.get("reason", ""))[:1000], str(data.get("decided_by", "Discord-Team"))[:100], app_id))
        c.execute("INSERT INTO activity(actor,action,detail) VALUES(?,?,?)",
                  (str(data.get("decided_by", "Discord-Team"))[:100], "Bewerbung entschieden", f"#{app_id}: {status}"))
        c.commit()
    return {"ok": True}

@app.post("/api/bot/applications/{app_id}/discord-message")
async def save_discord_message(app_id: int, request: Request, _=Depends(require_bot_key)):
    data = await request.json()
    with connect() as c:
        c.execute("UPDATE applications SET discord_message_id=?,discord_channel_id=? WHERE id=?",
                  (str(data.get("message_id", "")), str(data.get("channel_id", "")), app_id))
        c.commit()
    return {"ok": True}

@app.get("/api/bot/pending-applications")
def pending_applications(_=Depends(require_bot_key)):
    with connect() as c:
        rows = c.execute("SELECT * FROM applications WHERE status='pending' AND discord_message_id IS NULL ORDER BY id ASC").fetchall()
    return [dict(x) for x in rows]
