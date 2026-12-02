# SYNC (local)

## Run it
1. Install Node.js 18 or newer from https://nodejs.org
2. In this folder:  `npm install`  then  `npm start`
3. Open http://localhost:3000
4. Friends on the same Wi-Fi: tap **Invite link** in a room. It lists the addresses they can open
   (the terminal prints them too). Rooms live in memory, so restarting the server clears them.

If a friend's device cannot open the link, allow Node.js through your firewall for **private networks**
(Windows shows a prompt the first time; on macOS use System Settings > Network > Firewall).

## Songs
Type a song name, press Search, pick a result. It plays in a video player that stays in sync for everyone.
YouTube is read from its public results page. If that ever breaks, set a free key and restart:
`YOUTUBE_API_KEY=your_key npm start`  (PowerShell: `$env:YOUTUBE_API_KEY="your_key"; npm start`)

## Sound on phones and other computers
Browsers block sound until you touch the page. Tap anywhere (or "Tap to play sound") once and it starts in sync.

## Backgrounds and themes
The Background button (bottom right) picks Flames, Water or Glow, plus 13 colour palettes. Each background remembers its own colours. Embers rise over the flames and bubbles over the water.

## Timeline
Drag the progress bar (or use the arrow keys when it is focused) to jump everyone to that moment. Needs the change-song permission.

## Pages
Inside a room: **Player** (now playing, video, queue, rating), **Chat** (chat, people, roles) and **Share** (QR code). A friend scans the QR, types a name and joins. Run `npm install` once after updating, because the QR code uses a new package. Tracks play on to the next one automatically, and a new track starts by itself when the queue was idle.

## Volume and song-matched themes
The Player page has a volume slider and mute button (saved per device). SYNC guesses each song's genre or language (Marathi, Hindi, Punjabi, Jazz, Metal, Rock, Hip hop, EDM, Lo-fi and more) from its title, channel, tags and description, then switches the theme and background to match. It cannot hear the audio, so it can be wrong. Turn it off in the Background menu ("Match the theme to each song").
