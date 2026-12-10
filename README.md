# MilanHD DiamondBot – Website & Admin-Dashboard

Node.js (Express) + SQLite + Socket.io (Live-Updates) + discord.js. Passwörter mit bcrypt gehasht, Sessions per HttpOnly-Cookie.

## Start
1. Node.js 20+ installieren, dann `npm install`
2. `.env.example` nach `.env` kopieren und ausfüllen (Bot-Token, Kanal-IDs, Team-Rollen-ID, Startpasswort für MilanHD, SESSION_SECRET)
3. `npm start` → Dashboard: `http://localhost:3000`, öffentliche Seite: `/support.html`

## Discord einrichten
- Developer Portal → Bot → **Message Content Intent** aktivieren.
- Bot-Rechte: Nachrichten senden, Links einbetten, Öffentliche Threads erstellen, In Threads senden, Nachrichtenverlauf lesen.
- `APPLICATION_CHANNEL_ID`: Bewerbungskanal (Annehmen/Ablehnen-Buttons mit optionalem Grund, Bewerber bekommt eine DM).
- `TICKET_CHANNEL_ID`: Jedes Ticket bekommt einen Thread. Antworten im Thread landen auf der Webseite und umgekehrt.
- `STAFF_ROLE_ID`: Nur diese Rolle darf Buttons in Discord benutzen. Diesen Kanal nur fürs Team sichtbar machen.

## Tickets von anderen Webseiten
Domain in `ALLOWED_ORIGINS` eintragen, dann:
```js
fetch('https://dein-server.de/api/public/tickets',{method:'POST',headers:{'Content-Type':'application/json'},
 body:JSON.stringify({author:'Name',subject:'Betreff',message:'Text',source:'Meine andere Seite'})})
```
Die Antwort enthält einen `token`; der Kunde verfolgt das Ticket unter `/support.html#t=TOKEN`.

## Rechte
Admins dürfen alles. Andere Rollen bekommen gezielt Zugriff auf: tickets, applications, forms, team.
Nur Admins können Admins ernennen; das Konto MilanHD ist geschützt.

## Produktion
HTTPS hinter einem Reverse-Proxy (z. B. Caddy/Nginx) betreiben und `HTTPS=1` setzen. Für viele Nutzer einen
persistenten Session-Store (z. B. Redis) statt des Standard-Speichers verwenden – sonst müssen sich nach einem Neustart alle neu einloggen.
`diamondbot.db` regelmäßig sichern. Die `.env` niemals hochladen oder teilen.
