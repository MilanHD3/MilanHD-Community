# MilanHD DiamondBot 2.0

Starter implementation with a FastAPI website/backend, SQLite database and discord.py bot.
Website and bot share the same SQLite database file on the same host.

## Requirements
- Python 3.11+
- A Discord application and bot, with the **Message Content Intent not required**
- Both services must run on the same machine and use the same `DATABASE_PATH`.

## Setup
1. Extract this folder on your server.
2. Create a virtual environment and install dependencies:

   ```bash
   python -m venv .venv
   # Windows: .venv\Scripts\activate
   # Linux: source .venv/bin/activate
   pip install -r requirements.txt
   ```

3. Copy `.env.example` to `.env` and set strong secrets:
   - `SESSION_SECRET`: long random secret
   - `ADMIN_USERNAME`: default `MilanHD`
   - `ADMIN_PASSWORD`: choose a new strong password
   - `DISCORD_TOKEN`: your **newly regenerated** bot token
   - `DATABASE_PATH`: absolute path to the shared SQLite database
   - `BOT_API_KEY`: long random key, same for bot and backend

4. Start the website/backend:

   ```bash
   uvicorn website.app:app --host 0.0.0.0 --port 8000
   ```

5. In another terminal, start the bot:

   ```bash
   python bot/main.py
   ```

6. Open `http://SERVER-IP:8000`. Change the initial admin password immediately.

## Discord setup
- Invite the bot with `bot` and `applications.commands` scopes.
- Give it permission to send messages, embed links and use application commands in your log channels.
- Run `/logs bewerbungen kanal:#bewerbungen` to configure the application log channel.
- Run `/logs tickets kanal:#ticket-logs` to configure ticket logs.
- Run `/logs allgemein kanal:#bot-logs` to configure general logs.

## Important deployment notes
- Never put a Discord token in frontend JavaScript, GitHub Pages, or a public repository.
- Do not expose `.env` or the SQLite database publicly.
- Use HTTPS behind a reverse proxy before using this outside a private test environment.
- This is a functional foundation, not a fully audited production service. Add backups, rate limiting,
  email verification and stronger operational monitoring before opening it publicly.
- For a multi-server deployment, use PostgreSQL and a shared database service instead of SQLite.
- The web application form is currently a public form; protect it with CAPTCHA/rate limiting before public launch.
