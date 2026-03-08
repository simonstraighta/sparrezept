# 🛒 SparRezept – KI-Rezeptgenerator aus Discounter-Angeboten

Generiert personalisierte Rezepte aus aktuellen Angeboten von Aldi, Lidl, Penny, Netto & Co.

## Datenquellen

- **Marktguru-API** – Liefert strukturierte Angebotsdaten (Preis, Händler, Produkt) nach PLZ
- **Claude AI (Anthropic)** – Generiert Rezepte aus den gefundenen Angeboten

## Setup

### 1. Voraussetzungen

- Node.js 18+ installiert
- Anthropic API Key ([hier erstellen](https://console.anthropic.com/))

### 2. Installation

```bash
git clone <dein-repo>
cd sparrezept
npm install
```

### 3. Starten

```bash
ANTHROPIC_API_KEY=sk-ant-dein-key npm start
```

Oder mit .env-Datei:

```bash
cp .env.example .env
# .env bearbeiten und API Key eintragen
npm start
```

App läuft auf **http://localhost:3000**

### 4. Entwicklung (Auto-Reload)

```bash
ANTHROPIC_API_KEY=sk-ant-dein-key npm run dev
```

## API-Endpoints

| Methode | Pfad | Beschreibung |
|---------|------|-------------|
| GET | `/api/offers?plz=10115` | Alle Angebote für PLZ |
| GET | `/api/offers/search?plz=10115&q=Lachs` | Einzelne Produktsuche |
| POST | `/api/recipes` | Rezepte generieren (Body: `{offers, diet, personCount}`) |
| GET | `/api/health` | Health Check |

## Deployment

### Vercel / Railway / Render

1. Repo pushen
2. `ANTHROPIC_API_KEY` als Environment Variable setzen
3. Build Command: `npm install`
4. Start Command: `npm start`

### Docker

```dockerfile
FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
```

## Kosten

- **Marktguru-API**: Kostenlos (öffentliche API-Keys)
- **Claude API**: ~$0.003–0.01 pro Rezeptgenerierung (Sonnet 4)
- **Hosting**: Kostenlos auf Railway/Render Free Tier

## Architektur

```
Browser → Express Backend → Marktguru API (Angebotsdaten)
                          → Claude API (Rezeptgenerierung)
```

## Lizenz

MIT
