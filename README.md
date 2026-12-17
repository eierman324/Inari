# MathePeace

Frieden statt Battle: MathePeace zeigt deine MatheBattle-Battles übersichtlich an und erklärt jede Aufgabe Schritt für Schritt mit KI.

Live: [mathepeace.eierman.cc](https://mathepeace.eierman.cc) (Beta, zurzeit kostenlos)

> Inoffizielles Schülerprojekt. Nicht verbunden mit MatheBattle oder dessen Betreiber.

## Was schon geht

- **Login** bei MathePeace mit Google, Discord oder E-Mail-Link. Ein Konto kann mehrere MatheBattle-Zugänge speichern.
- **Battles auf einer Seite**: offen und vorbei getrennt, mit Enddatum und Fortschritt pro Aufgabentyp. Ein Klick führt direkt zur Aufgabe, auch am Handy.
- **Lösungsweg erklären**: DeepSeek erklärt die Aufgabe in nummerierten Schritten, auch bei Schaubildern. Ist das Antwortfeld leer, trägt die KI ihr Ergebnis ein. Abgeben tust du selbst.
- **Battle lösen**: Die KI rechnet ausgewählte Aufgabentypen durch und gibt ab, bis jeder Typ fertig ist oder du abbrichst. Nach dem zweiten Fehler lässt sie einen Typ, wie er ist. Die Abgaben zählen bei MatheBattle wie deine eigenen.

## Datenschutz

- MatheBattle-Zugangsdaten liegen mit AES-256-GCM verschlüsselt in der Datenbank, der Schlüssel (`CRED_KEY`) liegt getrennt davon als Worker-Secret.
- Die MatheBattle-Sitzung reist verschlüsselt im Cookie zum Browser, der Worker selbst hält keinen MatheBattle-Zustand.
- An DeepSeek geht nur die Aufgabe (Text, Bild, Antwortformular), kein Name und kein Konto, und nur auf Knopfdruck.
- „Konto löschen“ entfernt alles. Details in der [Datenschutzerklärung](https://mathepeace.eierman.cc/datenschutz.html).

## Aufbau

| Pfad | Inhalt |
|------|--------|
| `src/index.js` | Cloudflare Worker: alle Wege zu MatheBattle, KI-Erklärung (`/api/battles`, `/api/page`, `/api/check`, `/api/explain`, …) |
| `src/mathebattle.js` | Login bei mathebattle.de und Parser für Battles, Aufgaben und Ergebnisse |
| `src/accounts.js` | MathePeace-Konten: OAuth (Google, Discord), E-Mail-Link, gespeicherte MatheBattle-Zugänge |
| `src/crypto.js` | AES-GCM-Versiegelung für Cookies und Zugangsdaten |
| `src/contact.js`, `src/turnstile.js` | Kontaktformular, Bot-Check mit Cloudflare Turnstile |
| `site/` | Landingpage, Impressum, Datenschutz |
| `site/app/` | Die App im Browser |
| `migrations/` | D1-Datenbank für Konten |
| `scripts/selftest.mjs` | Offline-Selbsttest des Workers gegen ein nachgebautes mathebattle.de |
| `scripts/probe.mjs` | Lokales Werkzeug: speichert MatheBattle-Seiten nach `probe/` (nur GET, gibt nichts ab) |

## Selbst betreiben

Voraussetzungen: Node.js und ein Cloudflare-Konto.

```sh
npx wrangler d1 create mathepeace            # database_id in wrangler.jsonc eintragen
npx wrangler d1 migrations apply mathepeace --remote
```

Secrets setzen mit `npx wrangler secret put <NAME>`:

| Name | Wofür |
|------|-------|
| `SESSION_KEY`, `CRED_KEY` | je 32 zufällige Bytes als Base64, z. B. `openssl rand -base64 32` |
| `DEEPSEEK_API_KEY` | KI-Erklärung und „Battle lösen“ |
| `GOOGLE_ID`, `GOOGLE_SECRET` | Login mit Google (optional) |
| `DISCORD_ID`, `DISCORD_SECRET` | Login mit Discord (optional) |
| `RESEND_KEY`, `MAIL_FROM` | Login per E-Mail und Kontaktformular (optional) |
| `CONTACT_TO` | Empfänger des Kontaktformulars (optional) |
| `TURNSTILE_SECRET` | Bot-Check; den Site-Key dazu in `site/turnstile.js` eintragen |

OAuth-Redirect-URIs: `https://<deine-domain>/auth/google/callback` und `/auth/discord/callback`. Die eigene Domain kommt in `routes` in `wrangler.jsonc`.

```sh
node scripts/selftest.mjs
npx wrangler deploy
```

Lokal: Secrets in `.dev.vars` eintragen und `npx wrangler dev` starten.

## Mitmachen

Fehler und Wünsche gern als [Issue](https://github.com/eierman324/MathePeace/issues), Pull Requests sind willkommen.

## Lizenz

[FSL-1.1-MIT](LICENSE): Quellcode lesen, prüfen und mitbauen ist erlaubt, ein konkurrierendes Angebot nicht. Jede Version wird zwei Jahre nach Veröffentlichung MIT-lizenziert.
