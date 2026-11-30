# SupplyChain Voice

SupplyChain Voice is a voice-first receiving discrepancy prototype for the Scaler × Wispr Flow hackathon. It demonstrates purchase order review, multilingual discrepancy capture, quantity validation, employee confirmation, local incident persistence, and manager review.

## Problem

Warehouse receiving teams need to record short shipments and damaged goods while they are handling deliveries. Typing a full exception report slows the receiving workflow, and a report with inconsistent quantities is hard for a manager to act on.

## Solution

Start from a purchase order, speak or enter a short discrepancy report, confirm extracted quantities, and submit a structured incident. The manager dashboard shows the saved report, its transcript and quantities, and lets a manager change its status.

## Features

- Seeded demo PO-1024 for ABC Suppliers: 100 Cardboard Boxes expected.
- Voice recognition through the browser when its Web Speech API is available.
- Manual transcript entry and ready-to-use English, Telugu-English, and Hindi-English samples as fallbacks.
- Deterministic transcript parsing and validation; no AI model, Ollama service, API key, or external database is required.
- Quantity summary for expected, received, damaged, missing, and usable units. The demo case (100 expected, 95 received, 8 damaged) yields **5 missing** and **87 usable**.
- Employee confirmation before submission.
- Manager incident list, original transcript and quantity details, and a resolve action for open incidents.
- Incident data persists in the browser's `localStorage` for that browser profile and origin.

## Run locally

Requires Node.js 20.12 or newer. There are no npm dependencies to install.

```sh
npm start
```

Open [http://localhost:4173](http://localhost:4173). Optional local settings can be copied from `.env.example` to `.env`; `PORT` changes the Node server port.

## Run with Docker Compose

Requires Docker Desktop or Docker Engine with the Compose plugin.

```sh
docker compose up --build -d
docker compose ps
```

Open [http://localhost:4174](http://localhost:4174). Compose builds a static production bundle and serves it with Nginx on container port 80. The default host port is 4174 so Docker can run alongside the local Node preview on 4173; set `APP_PORT` in `.env` to change it. To stop the service:

```sh
docker compose down
```

The container needs no API keys or secret environment variables. The app's browser speech recognition may rely on the browser vendor's speech service; manual transcript, sample, and quantity entry paths need no network service.

## Demo walkthrough

1. In a dedicated browser profile, use the mobile viewport, select PO-1024 and its Cardboard Boxes line, then choose the English sample. It is explicitly labelled as sample input, not voice. Use the microphone only if it succeeds in the browser you will record with; otherwise use the typed or sample fallback and identify it accurately.
2. Confirm the fields show expected **100**, received **95**, and damaged **8**; missing should be **5** and usable **87**.
3. Check the transcript and quantities, correct them if needed, choose **Continue to confirmation**, enter an employee name, verify the summary, and submit.
4. Open **Manager dashboard**. The new report appears in the incident list and contributes to the totals.
5. Choose **View incident** to inspect the submitted transcript, source, employee, timestamp and quantities. Resolve the open report.
6. Refresh the page to demonstrate that the report and status persist in the same browser profile and origin.

Use a fresh browser profile for a clean presentation; reports are kept in that profile's local storage. If the dashboard is not empty, use another clean profile rather than clearing existing browser data. Receiving and manager screens must use the same profile and origin; this is not cross-device synchronization.

## Checks and production build

```sh
npm test
npm run build
```

The tests cover the three built-in language samples, expected calculations, and invalid quantity cases. The production build copies the static app to `dist/`; Docker uses the same build script in its build stage. There is no compile-time framework or runtime package installation.

## Limitations

- PO-1024 and its supplier are seeded demo data, not a live purchasing-system integration.
- Transcript extraction is rule-based and expects quantity labels such as “expected,” “received,” and “damaged.” It is not generative AI and is not a substitute for employee confirmation.
- Voice recognition depends on browser support, microphone permission, network availability and recognition accuracy. Speech quality can vary with language, accent and background noise. Verify microphone access in your target browser. Typed or sample input can be used when voice recognition is unavailable.
- Incidents are stored only in one browser profile and origin; they are not shared across devices or users, and clearing site data removes them.
- The three seeded POs have multiple lines each. The manager view is lightweight and has no authentication, role separation, or server database.

## Repository and configuration notes

- `.env.example` documents only the local server and Compose host ports; no secrets are required.
- `.dockerignore` excludes local configuration, development artifacts, and any file named `OllamaSetup.exe` from the Docker build context.
- No user-testing or model-performance claims are made. Review and select a repository license before public release; no license has been assumed.
