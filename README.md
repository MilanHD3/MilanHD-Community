# Crew-Zentrale – Teamverwaltung & Tickets

Komplette Web-App (Node-Server + Datenbank + Webseite). Die `index.html` allein funktioniert nicht, sie braucht den Server.

Webseite mit Server: Team-Login, Teamverwaltung, Tickets mit Chat und Discord-Webhook.
Alle Tickets liegen in einer Datenbank, jeder Teamler sieht sie in jedem Browser.

## Einrichtung (alles kostenlos)

### 1. Datenbank bei Neon
1. Konto auf https://neon.tech erstellen und ein neues Projekt anlegen.
2. Die Connection string (beginnt mit `postgresql://`) kopieren.

### 2. Code auf GitHub
1. Neues Repository erstellen (am besten privat).
2. Alle Dateien dieses Ordners hochladen (`server.js`, `package.json`, Ordner `public`, `.gitignore`).

### 3. Hosting bei Render
1. Auf https://render.com mit GitHub anmelden, New -> Web Service, dein Repository wählen.
2. Build Command: `npm install` – Start Command: `npm start` – Plan: Free.
3. Unter Environment diese Variablen anlegen:

| Name | Wert |
|---|---|
| `ADMIN_PASSWORD` | dein Admin-Passwort (mind. 6 Zeichen) |
| `DATABASE_URL` | die Connection string von Neon |
| `WEBHOOK_URL` | dein neuer Discord-Webhook |
| `SECRET` | irgendein langer zufälliger Text |

4. Deploy starten. Danach läuft die Seite unter der Render-Adresse.

## Benutzung
- Admin: Team-Login mit dem Admin-Namen (am Anfang `Admin`) und `ADMIN_PASSWORD`. Den Namen änderst du unter Team -> Dein Admin-Name.
- Der Admin fügt unter Team Mitglieder mit eigenem Passwort hinzu.
- Besucher öffnen Tickets ohne Login und sehen nur ihre eigenen. Das Team sieht alle.

## Rechte und Mitglieder bearbeiten
Unter Team -> Bearbeiten (nur Admin) änderst du pro Mitglied: Login-Name, Discord-Name, Rang, Passwort (Reset) und die Rechte:
- Tickets sehen, Antworten, Schließen/Öffnen, Löschen, Team sehen.
- Vorlagen: Supporter, Moderator, Senior. Einzelne Haken kannst du danach frei setzen.
- Änderungen gelten sofort, auch wenn die Person gerade eingeloggt ist.

## Hinweise
- Der kostenlose Render-Dienst schläft nach Inaktivität ein, der erste Aufruf dauert dann etwa eine Minute.
- Den Webhook nie in den Code oder ins Repository schreiben, nur in die Umgebungsvariablen.
- Lokal testen: `ADMIN_PASSWORD=deinpasswort npm start` (ohne `DATABASE_URL` speichert er in `data.json`).
