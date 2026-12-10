import os, json, asyncio
import aiohttp
import discord
from discord import app_commands
from discord.ext import commands, tasks
from discord.ui import View, Button, Modal, TextInput
from dotenv import load_dotenv
from website.db import connect, init_db

load_dotenv()
TOKEN = os.getenv("DISCORD_TOKEN", "")
API_KEY = os.getenv("BOT_API_KEY", "")
API_BASE = os.getenv("APP_BASE_URL", "http://localhost:8000").rstrip("/")
init_db()

def setting(key):
    with connect() as c:
        row = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else None

def set_setting(key, value):
    with connect() as c:
        c.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                  (key, str(value)))
        c.commit()

def log_activity(actor, action, detail):
    with connect() as c:
        c.execute("INSERT INTO activity(actor,action,detail) VALUES(?,?,?)", (actor, action, detail))
        c.commit()

class DecisionModal(Modal):
    def __init__(self, application_id: int, decision: str):
        super().__init__(title="Bewerbung entscheiden")
        self.application_id = application_id
        self.decision = decision
        self.reason = TextInput(label="Begründung (optional)", required=False, max_length=1000,
                                style=discord.TextStyle.paragraph, placeholder="Optional …")
        self.add_item(self.reason)

    async def on_submit(self, interaction: discord.Interaction):
        await apply_decision(interaction, self.application_id, self.decision, str(self.reason.value or ""))

class ApplicationView(View):
    def __init__(self, application_id: int):
        super().__init__(timeout=None)
        self.application_id = application_id
        accept = Button(label="Bewerbung annehmen", style=discord.ButtonStyle.success,
                        emoji="✅", custom_id=f"diamond:accept:{application_id}")
        reject = Button(label="Bewerbung ablehnen", style=discord.ButtonStyle.danger,
                        emoji="❌", custom_id=f"diamond:reject:{application_id}")
        accept.callback = self.accept_callback
        reject.callback = self.reject_callback
        self.add_item(accept); self.add_item(reject)

    async def accept_callback(self, interaction):
        if not interaction.user.guild_permissions.manage_guild:
            return await interaction.response.send_message("Dafür benötigst du die Berechtigung **Server verwalten**.", ephemeral=True)
        await interaction.response.send_modal(DecisionModal(self.application_id, "accepted"))

    async def reject_callback(self, interaction):
        if not interaction.user.guild_permissions.manage_guild:
            return await interaction.response.send_message("Dafür benötigst du die Berechtigung **Server verwalten**.", ephemeral=True)
        await interaction.response.send_modal(DecisionModal(self.application_id, "rejected"))

async def apply_decision(interaction, app_id, status, reason):
    with connect() as c:
        row = c.execute("SELECT * FROM applications WHERE id=?", (app_id,)).fetchone()
        if not row:
            return await interaction.response.send_message("Bewerbung nicht gefunden.", ephemeral=True)
        if row["status"] != "pending":
            return await interaction.response.send_message("Diese Bewerbung wurde bereits entschieden.", ephemeral=True)
        c.execute("UPDATE applications SET status=?,reason=?,decided_by=?,decided_at=CURRENT_TIMESTAMP WHERE id=?",
                  (status, reason, str(interaction.user), app_id))
        c.execute("INSERT INTO activity(actor,action,detail) VALUES(?,?,?)",
                  (str(interaction.user), "Bewerbung entschieden", f"#{app_id}: {status}"))
        c.commit()
    async with aiohttp.ClientSession() as session:
        try:
            await session.post(f"{API_BASE}/api/bot/applications/{app_id}/decision",
                json={"status":status,"reason":reason,"decided_by":str(interaction.user)},
                headers={"x-bot-api-key":API_KEY}, timeout=8)
        except Exception as e:
            print("API-Synchronisierung fehlgeschlagen:", e)
    msg = interaction.message
    if msg:
        embed = msg.embeds[0] if msg.embeds else discord.Embed(title=f"Bewerbung #{app_id}")
        embed.color = discord.Color.green() if status == "accepted" else discord.Color.red()
        embed.add_field(name="Status", value="Angenommen" if status=="accepted" else "Abgelehnt", inline=True)
        embed.add_field(name="Entschieden von", value=interaction.user.mention, inline=True)
        if reason: embed.add_field(name="Begründung", value=reason[:1000], inline=False)
        await msg.edit(embed=embed, view=None)
    await interaction.response.send_message("Entscheidung wurde gespeichert.", ephemeral=True)
    if row["discord_user_id"]:
        try:
            user = await bot.fetch_user(int(row["discord_user_id"]))
            await user.send(f"Deine Bewerbung bei **{interaction.guild.name if interaction.guild else 'DiamondBot'}** wurde {'angenommen' if status=='accepted' else 'abgelehnt'}." + (f"\nBegründung: {reason}" if reason else ""))
        except Exception:
            pass

class DiamondBot(commands.Bot):
    async def setup_hook(self):
        # Re-register persistent views after every restart.
        with connect() as c:
            ids = c.execute("SELECT id FROM applications WHERE status='pending' AND discord_message_id IS NOT NULL").fetchall()
        for row in ids:
            self.add_view(ApplicationView(row["id"]))
        await self.tree.sync()
        publish_pending.start()

intents = discord.Intents.default()
bot = DiamondBot(command_prefix="!", intents=intents)

logs = app_commands.Group(name="logs", description="Konfiguriere die DiamondBot-Logkanäle")

@logs.command(name="bewerbungen", description="Setzt den Bewerbungskanal")
@app_commands.checks.has_permissions(manage_guild=True)
async def logs_applications(interaction: discord.Interaction, kanal: discord.TextChannel):
    set_setting(f"applications_channel_{interaction.guild_id}", kanal.id)
    await interaction.response.send_message(f"Bewerbungs-Logs werden ab jetzt in {kanal.mention} gesendet.", ephemeral=True)

@logs.command(name="tickets", description="Setzt den Ticket-Logkanal")
@app_commands.checks.has_permissions(manage_guild=True)
async def logs_tickets(interaction: discord.Interaction, kanal: discord.TextChannel):
    set_setting(f"tickets_channel_{interaction.guild_id}", kanal.id)
    await interaction.response.send_message(f"Ticket-Logs werden ab jetzt in {kanal.mention} gesendet.", ephemeral=True)

@logs.command(name="allgemein", description="Setzt den allgemeinen Logkanal")
@app_commands.checks.has_permissions(manage_guild=True)
async def logs_general(interaction: discord.Interaction, kanal: discord.TextChannel):
    set_setting(f"general_channel_{interaction.guild_id}", kanal.id)
    await interaction.response.send_message(f"Allgemeine Logs werden ab jetzt in {kanal.mention} gesendet.", ephemeral=True)

@logs.command(name="anzeigen", description="Zeigt die aktuellen Log-Einstellungen")
@app_commands.checks.has_permissions(manage_guild=True)
async def logs_show(interaction: discord.Interaction):
    keys = [("Bewerbungen","applications"),("Tickets","tickets"),("Allgemein","general")]
    lines=[]
    for label,key in keys:
        cid=setting(f"{key}_channel_{interaction.guild_id}")
        lines.append(f"**{label}:** <#{cid}>" if cid else f"**{label}:** Nicht festgelegt")
    await interaction.response.send_message("\n".join(lines), ephemeral=True)

@logs.command(name="entfernen", description="Entfernt eine Log-Konfiguration")
@app_commands.checks.has_permissions(manage_guild=True)
@app_commands.choices(bereich=[
    app_commands.Choice(name="Bewerbungen",value="applications"),
    app_commands.Choice(name="Tickets",value="tickets"),
    app_commands.Choice(name="Allgemein",value="general")])
async def logs_remove(interaction: discord.Interaction, bereich: app_commands.Choice[str]):
    with connect() as c:
        c.execute("DELETE FROM settings WHERE key=?", (f"{bereich.value}_channel_{interaction.guild_id}",))
        c.commit()
    await interaction.response.send_message(f"{bereich.name}-Logkonfiguration entfernt.", ephemeral=True)

bot.tree.add_command(logs)

@tasks.loop(seconds=5)
async def publish_pending():
    with connect() as c:
        rows = c.execute("SELECT * FROM applications WHERE status='pending' AND discord_message_id IS NULL ORDER BY id ASC LIMIT 10").fetchall()
    for row in rows:
        # Use the first configured guild application channel available.
        guild_ids = [g.id for g in bot.guilds]
        channel = None
        for gid in guild_ids:
            cid = setting(f"applications_channel_{gid}")
            if cid:
                channel = bot.get_channel(int(cid))
                if channel: break
        if not channel: continue
        try:
            answers = json.loads(row["answers"])
            embed = discord.Embed(title=f"Neue Bewerbung #{row['id']}", color=discord.Color.blurple())
            embed.add_field(name="Bewerbername", value=row["applicant_name"][:200], inline=True)
            embed.add_field(name="Discord", value=row["discord_tag"] or (f"<@{row['discord_user_id']}>" if row["discord_user_id"] else "Nicht angegeben"), inline=True)
            embed.add_field(name="Datum", value=row["created_at"], inline=False)
            for question, answer in list(answers.items())[:15]:
                embed.add_field(name=str(question)[:250], value=str(answer)[:1000] or "—", inline=False)
            embed.add_field(name="Status", value="Ausstehend", inline=True)
            message = await channel.send(embed=embed, view=ApplicationView(row["id"]))
            with connect() as c:
                c.execute("UPDATE applications SET discord_message_id=?,discord_channel_id=? WHERE id=?",
                          (str(message.id), str(channel.id), row["id"]))
                c.commit()
        except Exception as e:
            print("Bewerbung konnte nicht gepostet werden:", e)

@bot.event
async def on_ready():
    print(f"DiamondBot online als {bot.user}.")

if __name__ == "__main__":
    if not TOKEN:
        raise SystemExit("DISCORD_TOKEN fehlt in der .env-Datei.")
    bot.run(TOKEN)
