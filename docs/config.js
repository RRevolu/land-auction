// Address of the game server. On your own computer, server.js is the server.
window.LAND_SERVER = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? ''
  : 'wss://br-holy-dew-bhlh6r7l-play.compute.c-10.eu-central-1.aws.neon.tech/play';
