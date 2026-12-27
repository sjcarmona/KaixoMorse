# Kaixo Morse – whatsappa offline

Send messages between two phones with no internet and no phone network. One phone flashes the
message in Morse code with its flashlight or screen. The other reads the light with its camera and
turns it back into text.

**Try it: [sjcarmona.github.io/KaixoMorse](https://sjcarmona.github.io/KaixoMorse/)** (free, no account, iPhone and Android)

## Bideoa euskaraz

<a href="media/kaixo-morse-eu.mp4"><img src="media/kaixo-morse-eu.jpg" width="270" alt="Kaixo Morse bideoa: telefono batek argiarekin KAIXO bidaltzen du eta besteak kamerarekin irakurtzen du"></a>

[▶ Ikusi bideoa](media/kaixo-morse-eu.mp4) (39 segundo, soinuarekin). ⚠️ Argi keinukari leunak ditu.

*A 39-second introduction in Basque, with sound. It contains soft flashing light.*

## Euskaraz, labur

1. **Bidali:** ukitu mezu bat edo idatzi zurea, eta zuzendu argia beste telefonora.
2. **Jaso:** ukitu **Jaso kamerarekin** eta jarri argia jomugaren barruan.
3. **Internetik gabe:** ireki aplikazioa behin internetarekin, gehitu hasierako pantailara, eta gero erabili edonon.

## How to use it

**Receive first.** On the receiving phone, tap **Jaso kamerarekin** (receive with the camera), allow
the camera, and keep the light inside the round target.

**Then send.** On the other phone, tap a quick message to send it straight away, or write your own
and tap **Bidali** (send). Hold both phones still until the message ends.

The app is in Basque by default. You can switch to Spanish or English in the settings (⚙), and the
**?** button opens the help.

If a message arrives garbled:

- move the phones closer together, or try somewhere darker
- tap **Doitu berriro** (readjust) on the receiving phone
- choose the slow speed in the sender's settings

A `□` in the text means one letter could not be recognised.

### Flashlight or screen

The app uses the flashlight when the browser allows it, which is usually the case in Chrome on
Android. Otherwise it flashes the whole screen, which does not reach as far.

## Use it without internet

Do this once, while you still have a connection:

1. Open [sjcarmona.github.io/KaixoMorse](https://sjcarmona.github.io/KaixoMorse/) in Safari on iPhone, or Chrome on Android.
2. Add it to the Home Screen. On iPhone: **Share > Add to Home Screen**. On Android: **⋮ > Install**.
3. Open it from the new icon while still online, and wait for **✓ Prest internetik gabe erabiltzeko** (ready to use without internet).
4. Turn on airplane mode and check that it opens.

Deleting the icon or the browser's data removes the saved copy.

## How it works

- **Sending.** Text is reduced to what Morse can carry: capitals, digits and common punctuation. Accents are dropped, but Ñ is kept.
- **Start and end signs.** Each message opens with `-.-.-` (KA) and closes with `.-.-.` (AR). The receiver measures the sender's speed from the flashes, so nobody has to agree on one beforehand.
- **Speeds.** One Morse dot lasts 0.3 s (slow), 0.2 s (normal) or 0.12 s (fast). "Kaixo" takes about 19 seconds at normal speed.
- **Finding the light.** The camera picture is divided into a 12 × 12 grid, and the app follows the cell whose brightness *changes* the most. Steady lights such as street lamps are ignored.
- **Offline.** A service worker saves the whole app on the phone the first time it is opened.

The web app is plain HTML, CSS and JavaScript, with no build step and no dependencies.

| File | What it does |
|---|---|
| `index.html` | Screens and styles |
| `app.js` | Flashlight, camera, messages and settings |
| `core.js` | Morse encoding and decoding, and finding the light. No browser code |
| `texts.js` | Every text in the app, in Basque, Spanish and English |
| `defaultMessages.txt` | The quick messages, one per line |
| `sw.js` | Keeps the app working offline |
| `test.mjs` | Tests, including a simulated camera |

## Develop

Run these from the folder that contains `index.html`:

```sh
python3 -m http.server 8000   # then open http://localhost:8000
node --test                   # run the tests
```

Opening `index.html` by double-clicking does not work, because browsers need a web address for this
kind of app. To use the camera from a phone, the page must be served over `https://`.

## Privacy and safety

- Messages stay on your phone, and camera pictures are read there and thrown away. Nothing is uploaded.
- Morse code is not encrypted: anyone who can see the light can read the message.
- Flashing lights can trigger seizures in people with photosensitive epilepsy.
- Do not look at the flashlight up close, and never point it at drivers or aircraft.
- This app does not alert anyone. In an emergency, always try calling 112 first.

## Authors

Carlos Martinez Altuna and Santiago Javier Carmona. For questions and suggestions, use the contact in the app's **?** help.

Kaixo Morse is not affiliated with WhatsApp.
