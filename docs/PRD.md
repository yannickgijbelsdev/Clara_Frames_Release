# Clara Frames — vMix Overlay Platform (PRD)

## Original problem statement
Platform met MFA-login dat API's levert voor vMix (video software) om overlays te tonen: logo, klok, getimede tekst met foto, enz. Design volgt de Clara Campaigns LAYOUT MVP. UI in het Engels, communicatie met gebruiker in het Nederlands.

## Core requirements
- MFA Auth (TOTP, mandatory).
- 16:9 drag & drop scene editor (vMix GT Designer-stijl) met layer ordering.
- Elementen: Text, Clocks, Images, Videos, HTML Overlays, API sources, Ticker-bars.
- vMix export / API output per element, met auto-sync / live polling.
- Media Library (upload naar Hetzner S3).
- Sequence-architectuur (Overlays & Sequences), timed schedules + countdowns, Timeline-pagina.
- Forms builder, iTunes integratie.
- Live data rendering in previews.
- Timeline stream monitoring (HLS + Vimeo) met audio-meters.

- Studio (`/studio`): mixen en uitzenden zonder vMix. Het programma in `backend/studio` draait op de studio-pc (camera's, NDI, SDI, overlays, RTMP, SRT, opname) en luistert op `ws://127.0.0.1:47800`; de pagina is de bediening. `GET /api/studio/download` geeft de installer. Verhoog `__version__` in `backend/studio/clara_studio/__init__.py` bij elke wijziging, dan meldt de pagina de nieuwe versie. Het volume van de hele uitzending (`set_volume`) zit na de mixer en geldt voor alle uitvoer.
- Automatisch wisselen in de Studio (`clara_studio/autocut.py`): per microfoon kies je een camera, de Studio schakelt naar wie praat. Totaalbeeld als meerdere mensen tegelijk praten of het vijf seconden stil is. Hetzelfde kan in vMix (`clara_studio/vmix.py`, TCP-API op poort 8099, elke 0,1 s gelezen). Wie zelf schakelt, in de Studio of in vMix, pauzeert de automatische wissels en pancartes; na 5 minuten zonder handmatige cut (`talk.after_cut`) gaan ze vanzelf verder. Elke cut in vMix die niet van de Studio komt, telt als handmatig, ook uit scripts en snelkoppelingen.
- Studio naar Clara: de uitvoer "Clara Video Endpoint" (`clara_studio/clara.py`) stuurt stukken video van vier seconden via de API van Clara (`/api/video-link`, met een koppelsleutel per site uit Clara > Video endpoints > Connect Clara Frames). Clara toont ze met een eigen speler; YouTube is niet nodig.
- Presentator na de now playing (`style.content` van een Now playing-ontwerp: `song`, `both` of `presenter`): het nummer blijft `songSec` seconden, daarna komt wie live is, met foto, naam, show en een balk die toont hoe ver de show is, tot het volgende nummer. De gegevens komen uit een bron van het type `builtin_onair`: het openbare schema van Clara dat grk.fm ook gebruikt (`/api/public/schedule/grk/grk/range`) en de foto's van `/api/rds/show/{id}/presenter-image/{1-3}.png`. Een show over middernacht staat in Clara als twee shows en wordt weer één (`on_air_values` in `server.py`). De keuze tussen nummer en presentator staat in `phaseOf` in `frontend/public/engine/now-playing.js`.
- Wie presenteert nu en wie erna (`style.content` = `next`): een Now playing-ontwerp met twee presentatoren, de instellingen van de tweede beginnen met `n`. Is er niemand live, dan staat de volgende op de eerste plaats. New flow → "Now and next" maakt in één keer het ontwerp uit een template (`NEXT_PRESETS`), de overlay en een flow in een scène (`lib/nowNext.js`). Een flow met `button` heeft op Flows en Operator een knop die de eerste overlay toont en weer weghaalt; op de Stream Deck doet de toets "Start, then next" hetzelfde.
- Programma van vandaag, morgen of zeven dagen (`style.content` = `schedule`, instellingen beginnen met `g`, templates `GUIDE_PRESETS`): bladzijden na elkaar in één ontwerp, uit het veld `programme` van de bron `builtin_onair`. Wat voorbij is valt weg; is er vandaag niets meer, dan komt morgen. New flow → "Programme" maakt alles in één keer. In een flow op tijd wacht het item met "play to the end" op de laatste bladzijde (`clara-series-end`).
- Uren zonder programma in Clara zijn "the feelgood station" met het GRK-logo, zoals op grk.fm (`station_at` in `server.py`), als nu en als straks; niet in de lijst van het programma, en niemand is dan live. Een voorbeeld toont wat nu bezig is, nooit vanzelf de volgende show; met "Preview" kies je zelf een komende show.
- Zelf gekozen shows (`gShows`, lijst van `Naam` of `Naam@1 10:00`; leeg = alle shows): kiezen bij Overlays → New overlay → "Shows", met de knop "Shows" op een overlay, in Flows en in het tabblad Programme. `gSpan` = `mixed` zet shows van verschillende dagen samen, elk één keer met de eerstvolgende dag en tijd. Regels in `lib/showChoice.js` en `pagesOf` in de engine.
- Op beeld staat altijd de naam van de dag, nooit "Vandaag" of "Morgen" (`dayWords`).
- Sneeuw: knop "Turn snow off" bij Overlays, Flows en Operator zet de sneeuw van alle Now playing-ontwerpen in het project uit en weer aan (`snow_off` op het project, waarde `clara:snow` tussen de bronwaarden, dus open pagina's volgen vanzelf). Hoeveel sneeuw een ontwerp heeft, blijft in de editor staan.
- Pancarte per show: `style.content` = `presenter` met `ofShow` (`Naam` of `Naam@1 10:00`). Zelfde uitzicht als "Nu live", maar altijd over die ene show: tijdens de show met de balk, anders met de dag en de uren van de volgende keer (een regel zoals "Binnenkort op GRK" erboven staat standaard uit). De foto staat standaard in de GRK-cirkel met bewegende ringen; een andere vorm kies je bij het maken, met de knop "Show" of in de editor. Staat de show niet in de komende dagen, dan blijft het ontwerp leeg. Vier sjablonen (`SHOW_PRESETS`) in Overlays → New overlay → "One per show" en in Flows → New flow; elke aangevinkte show krijgt een eigen overlay, en met een scene een eigen knop. Flows met dezelfde `group` staan nooit samen in beeld: wie start, haalt de andere weg.
- Visuals tijdens een programma (`during` op een flow: `{sourceId, shows}`, namen of `Naam@1 10:00` zoals `gShows`): foto's, video's of overlays die alleen in beeld komen terwijl een gekozen programma uit Clara bezig is. Maken in Flows → New flow of Overlays → New overlay → "During a programme" (`ShowVisuals.jsx`, `createVisuals`), of op elke bestaande flow met "Only during a programme". De triggers tellen dan alleen tijdens het programma ("always" = zodra het programma start); aan het einde gaat de flow van het scherm, behalve als hij live gespeeld wordt. Met de hand starten kan altijd. De overlaypagina rekent zelf met het veld `programme` (`showWindows`, staat in `lib/flow.js` en in het blok `[flow-triggers]`). Zonder programma uit Clara start er niets vanzelf. `WHOLE_SHOW` als duur = blijft tot het programma gedaan is.
- Databronnen worden tegelijk opgehaald; een bron die traag of stuk is houdt de andere niet tegen (na 5 s telt het laatste antwoord, na een fout 20 s pauze).
- Elk onderdeel van een Now playing-ontwerp apart te bewerken (`components/NowPlayingParts.jsx`, `lib/nowPlayingEdit.js`): klikken, slepen, hoek trekken, pijltjes, verbergen. Zodra één regel van een blok verplaatst wordt, krijgen alle regels van dat blok een eigen plaats (`free`), precies waar ze stonden. In het programma geldt één indeling voor alle shows (`gFree`, plaatsen in % van het vak). Eigen teksten, afbeeldingen en vlakken staan in `style.extras`; tussen { } vult een tekst zichzelf in.
- Intro (`introOn`): eerst enkele woorden zoals "Nu op GRK", daarna de rest, bij het in beeld komen of ook bij elk nieuw nummer. Kant-en-klare animaties staan in `lib/introAnimations.js`; eigen HTML draait in een iframe met alleen `allow-scripts`, zodat ze niet bij de pagina kan.
- Geluidsbewerking van een uitzending (`backend/studio/clara_studio/processing.py`, alleen numpy): automatisch niveau, vijf banden met elk een compressor, stereobreedte, vaste luidheid (LUFS) en een begrenzer op -1 dB die altijd werkt. De Studio roept ze aan tussen de mixer en de uitvoer. In de cloud draait hetzelfde bestand als apart programma tussen twee PulseAudio-apparaten (`out` en `air`), dat ook het volume regelt. `PUT /api/cloud/streams/{id}/processing` en `set_processing` veranderen ze tijdens het uitzenden; het paneel is `SoundProcessor.jsx`.
- Uitzenden vanuit de cloud (Studio-pagina, `backend/cloud.py`, collectie `cloud_streams`): een verborgen browser op de server toont `/api/public/cloud/{token}` (scène, overlay of now playing, met eventueel een radiostream als geluid) en FFmpeg stuurt het naar RTMP of een Clara Video Endpoint. Alle uitzendingen samen blijven op enkele processorkernen (`CORES`) en binnen `CLOUD_CAPACITY` (standaard 2: 720p telt voor 1, 1080p voor 2). `PUT /api/cloud/streams/{id}/volume` regelt het volume, ook tijdens het uitzenden (in de geluidsbewerking). `GET /api/cloud/sound` geeft het geluid voor de meters (tien waarden per seconde), een pagina die in 1080p te zwaar is wordt vanzelf op 720p getekend en vergroot (`LIGHT_SIZE`), en de kaart waarschuwt als de pagina te weinig beelden per seconde haalt (`fps`). Sleutels staan versleuteld met een sleutel uit `JWT_SECRET`. `on` in de database blijft staan bij een update, dan gaat de uitzending vanzelf verder; alleen op dezelfde machine, want de back-upserver krijgt elk uur een kopie van de database. Chromium, Xvfb en PulseAudio zitten niet in de image van de VDC en worden na elke start met apt geïnstalleerd; `GET /api/` toont de stand (`cloud`). Tests: `backend/tests/cloud` (echte browser) en `tests/security/test_cloud.py`.

- Stream Deck (`/stream-deck`): plugin voor Elgato Stream Deck in `backend/streamdeck` (zie README daar). Bedient de Studio rechtstreeks op dezelfde pc en flows via `/api/streamdeck/*` met een eigen sleutel per toestel. Verhoog `Version` in `manifest.json` bij elke wijziging en commit de gebouwde bestanden mee. De pagina toont het gedetecteerde toestel; de gekozen toetsen staan per toestel in `streamdeck_devices` en de plugin haalt ze op via `/api/streamdeck/sync`.

- Klanten (`/customers`, collectie `customers`): een admin maakt klanten en zet er meerdere projecten onder (`customer_id` van een project in `workspaces`). Projecten verhuizen met alles erin. Een operator, editor of presenter kan aan één klant hangen (`customer_id` van de gebruiker) en ziet dan alleen die projecten, ook de Studio's, Stream Decks en de mediabibliotheek (`backend/scope.py`).
- Branding (`/branding`, veld `branding` van een project in `workspaces`): kleuren, logo en lettertypes op één plaats. `frontend/src/lib/branding.js` vult ze in bij wat nieuw gemaakt wordt (templates, nieuwe scènes, overlays en elementen) en in de keuzelijst van elk kleurveld (`<datalist id="brand-colors">`). Wat al bestaat verandert niet vanzelf; een Now playing-ontwerp krijgt ze met "Use the branding".

- Drie modussen: Operator (`/operator`), Editor en Presenter (`/presenter`). De rol van een gebruiker bepaalt de rechten op de server (`MEMBER_RIGHTS` in `server.py`), `frontend/src/lib/modes.js` bepaalt welke pagina's iemand ziet. De Studio meldt zelf aan `/api/studio/live` welke camera live is (`clara_studio/frames.py`), met een sleutel die de Studio-pagina automatisch aanvraagt. Zolang iemand kijkt, stuurt ze ook kleine beelden (`/api/studio/picture`, 480x270, hoogstens 5 per seconde, zonder geluid).

## Terminology
- "Overlays" = individuele designs (DB/model: `pancartes`).
- "Sequences" = geordende lijsten (DB/model: `flows`).

- Schermen (`/screens`, collectie `screens`): tv's die samen horen, met grootte in inch en plaats in cm. Een scherm toont zijn deel van het beeld over alle schermen (`use: wall`) of iets eigens (`own`); meer items wisselen elkaar af. `frontend/public/engine/screens.js` tekent zowel de preview als de tv-pagina (`TV_HTML` in `server.py`); verhoog na een wijziging `VERSION` daar, in `src/lib/screens.js` en in `server.py`, dan laden de tv's vanzelf de nieuwe versie. Een tv opent `/tv`, toont een code en vraagt daarna elke 2 seconden `/api/public/tv/state` (collectie `tvs`). Alles beweegt op de klok van de server, zodat de tv's gelijk lopen. Een item van soort `free` is een vrije indeling: `parts` (`ScreenPart`) met een plaats in % van het scherm of van alle schermen samen, bewerkt in `components/screens/LayoutEditor.jsx`. Elk gewoon item wordt met `toFree` een vrije indeling. Presentator, balk en programma komen uit `show_source_id` van de schermen. Kant-en-klare templates staan in `src/lib/screenTemplates.js`, eigen templates in de collectie `screen_templates`.

## Architecture
- Frontend: React + Tailwind + shadcn/ui, hls.js, Web Audio API. Auth via cookies.
- Backend: FastAPI + PyMongo (PyObjectId), `requests.Session` voor resiliente scraping.
- Auth: custom JWT + mandatory TOTP (PyOTP), two-step login (password -> mfa/verify).

## Recently implemented
- 2026-06: VU-meter vervangen door simpele vMix-stijl meter — twee kale verticale balken in Clara Frames blauw (#5f6da6), rood piektopje, geen omkadering. (`VUMeter.jsx`, `StreamMonitor.jsx`) — VERIFIED (screenshot).
- Analoge VU-meter + audio routing voor muted HLS streams (vervangen door bovenstaande).
- HLS/Vimeo stream monitoring in Timeline, view switcher, enable-audio.
- Multiple sequences per scene, duplicate/rename sequences & scenes.
- Permanente API-source fix (requests.Session, retries, timeouts).
- Auto-save (1s debounce) over Overlay/Sequence/Scene editors.
- Live mini-previews per scene in Timeline, trigger-now & stop/interrupt sequences.

## Backlog
- P0: Refactor `backend/server.py` (>2600 regels) naar modulaire routers (auth, scenes, media, forms, streams).
- P1: WebSockets/SSE voor real-time overlay updates (nu polling).
- P2: Email alert bij nieuwe form submission.
- P2: Export messages als CSV.
- P2: Embed-snippet (iframe) voor forms.
- P2: Top-list overzicht (meest aangevraagde songs per form).

## Key files
- Backend: `backend/server.py`
- Frontend components: `VUMeter.jsx`, `StreamMonitor.jsx`, `PancarteView.jsx`, `SceneCanvas`, `AppLayout.jsx`
- Pages: `Login`, `Scenes`, `SceneEditor`, `Overlays`, `Flows`, `Timeline`, `Sources`
- Lib: `elementDefs.js`, `elementRender.jsx`, `schedule.js`, `useAutoSave.jsx`

- Geen automatische pancartes terwijl iemand praat of kort na een handmatige cut. De Studio luistert naar de gekozen microfoons (`talk` in de instellingen, `_listen_step` en `manual_cut()` in `clara_studio/engine.py`) en meldt `talking` en `hands_on` aan `/api/studio/live`. Per omgeving is er ook een knop (`/api/hold`). De overlaypagina vraagt `hold` op via `/public/scene/{token}/control`, ook vlak voor elke automatische start; een wachtende start volgt zodra het mag. Met `overTalk` op een flow geldt de regel niet.
- Shows (`/shows/:id`, collectie `shows`): een getekende flow die camera's, overlays, player, schermen, geluid en uitzending samen laat lopen. De regels staan in `backend/shows.py`, de server voert ze uit (`run_shows`, één server tegelijk via `locks`). De Studio (vanaf 0.8.0, ook voor vMix) haalt opdrachten op via `/api/studio/cues`; overlays en video's komen als `show_cues` in de scène; TV's krijgen een tijdelijke `takeover`. Een run werkt met de tekening van bij de start. De standaardwaarden in `lib/show.js` en `Block` in `shows.py` moeten gelijk blijven.
- Veilige zone in de editors van scènes, overlays en Now playing: een raster met marge (`src/lib/safeArea.js`, `components/SafeArea.jsx`). Slepen, vergroten en nieuwe elementen blijven erbinnen; wat erbuiten ligt krijgt een melding met "Bring inside". Alleen in de editor: niets ervan wordt bewaard of uitgezonden, de instelling staat in de browser. Een nieuw soort Now playing-onderdeel met een eigen plaats hoort in `src/lib/nowPlayingParts.js`.
