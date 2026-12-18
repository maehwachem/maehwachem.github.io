'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocket, WebSocketServer } = require('ws');
const {randomBytes, randomInt} = require('node:crypto');
const worlds = require('./worlds.json');
const {createBotController} = require('./bots.cjs');
const botsByMap = Object.fromEntries(Object.entries(worlds).map(([id, world]) => [id, createBotController(world)]));
const validMap = id => typeof id === 'string' && Object.hasOwn(worlds, id);
const MAX_HP = 3, MAX_AMMO = 3, BALL_RADIUS = .12, PLAYER_RADIUS = .4;
const WALK_SPEED = 4.6, RUN_SPEED = 6.6;
const BODY = [[.44,.44],[1.02,.35],[1.52,.27]];
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DT = .025, LOST_SEAT_MS = 15000;

const opposing = side => side === 'blue' ? 'red' : 'blue';
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const finite = (value, otherwise = 0) => Number.isFinite(value) ? value : otherwise;
const online = player => player.bot || Boolean(player.socket);
const people = room => [...room.players.values()].filter(player => !player.bot);
const waitingForPlayer = room => people(room).some(player=>!player.socket);
const modes = {team:4,coop:2,duel:2};
const freshInput = () => ({mx:0,my:0,gather:false,crouch:false,run:false});
const nearPile = (world, player) => world.piles.some(pile => Math.hypot(player.x-pile.x, player.z-pile.z) < 1.9);

function resolveWall(player, wall) {
  const dx = player.x - clamp(player.x, wall.minX, wall.maxX);
  const dz = player.z - clamp(player.z, wall.minZ, wall.maxZ);
  const distance = Math.hypot(dx, dz);
  if (distance >= PLAYER_RADIUS) return;
  if (distance > 0) {
    const scale = (PLAYER_RADIUS-distance)/distance;
    player.x += dx*scale; player.z += dz*scale;
    return;
  }
  const distances = [player.x-wall.minX, wall.maxX-player.x, player.z-wall.minZ, wall.maxZ-player.z];
  const side = distances.indexOf(Math.min(...distances));
  if (side===0) player.x=wall.minX-PLAYER_RADIUS;
  if (side===1) player.x=wall.maxX+PLAYER_RADIUS;
  if (side===2) player.z=wall.minZ-PLAYER_RADIUS;
  if (side===3) player.z=wall.maxZ+PLAYER_RADIUS;
}

function separate(player, other, minimum) {
  const dx=player.x-other.x, dz=player.z-other.z, distance=Math.hypot(dx,dz);
  if (distance >= minimum || distance === 0) return;
  const scale=(minimum-distance)/distance;
  player.x += dx*scale; player.z += dz*scale;
}

function begin(room) {
  const {spawn} = worlds[room.mapId];
  room.hp = {blue:MAX_HP, red:MAX_HP};
  room.balls = []; room.winner = null; room.phase = 'play'; room.round++;
  for (const side of ['blue','red']) {
    const members = [...room.players.values()].filter(player => player.side===side);
    members.forEach((player,index) => {
      Object.assign(player,{
        x: spawn[side][index].x, z: spawn[side][index].z,
        yaw: side==='blue' ? 0 : Math.PI, pitch:.3, ammo:MAX_AMMO,
        input:freshInput(), inputAt:0, gatherTime:0, crouch:false, gathering:false,
        stun:0, invulnerable:0, cooldown:0, throwAnim:0, shotUntil:0, shot:0, hit:0,
        route:null, refilling:false, blockedReload:null, nextShotAt:0, station:0,
      });
    });
  }
}

function fire(room, player) {
  const {yaw,pitch}=player, sin=Math.sin(yaw), cos=Math.cos(yaw), speed=15;
  room.balls.push({
    id:++room.ballId, side:player.side, x:player.x+.3*(cos-sin), y:1.55, z:player.z-.3*(sin+cos),
    vx:-sin*Math.cos(pitch)*speed, vy:Math.sin(pitch)*speed, vz:-cos*Math.cos(pitch)*speed, age:0,
  });
  player.ammo--; player.cooldown=.34; player.throwAnim=.28; player.shot++;
  player.gatherTime=0;
}

function movePlayers(room, now) {
  const world = worlds[room.mapId], {obstacles, targets, limits} = world;
  for (const player of room.players.values()) {
    player.cooldown=Math.max(0,player.cooldown-DT);
    player.stun=Math.max(0,player.stun-DT);
    player.invulnerable=Math.max(0,player.invulnerable-DT);
    player.throwAnim=Math.max(0,player.throwAnim-DT);
    if(player.bot) botsByMap[room.mapId](player,now,p => nearPile(world,p));
    const active=player.bot || (Boolean(player.socket) && now-player.inputAt < 400);
    const input=active ? player.input : freshInput();
    if(active && player.shotUntil>now && !player.stun && !player.cooldown && player.ammo){
      fire(room,player);player.shotUntil=0;
    } else if(!active || player.shotUntil<=now || !player.ammo) player.shotUntil=0;
    player.gathering=input.gather && !player.stun && !player.throwAnim && player.ammo<MAX_AMMO && nearPile(world,player);
    player.crouch=input.crouch || player.gathering;
    if (player.gathering) {
      player.gatherTime+=DT;
      if (player.gatherTime>=.75-1e-6) {player.ammo++; player.gatherTime=0;}
    } else player.gatherTime=0;
    if (player.stun || player.gathering) continue;
    const pace=player.bot ? 3.35 : input.run ? RUN_SPEED : WALK_SPEED;
    const speed=(player.crouch ? 2 : pace)*DT, length=Math.max(1,Math.hypot(input.mx,input.my));
    const mx=input.mx/length, my=input.my/length;
    player.x+= (Math.cos(player.yaw)*mx-Math.sin(player.yaw)*my)*speed;
    player.z+= (-Math.sin(player.yaw)*mx-Math.cos(player.yaw)*my)*speed;
    for (const other of room.players.values()) if (other!==player && online(other)) separate(player,other,.8);
    if(room.mode!=='duel') for (const target of Object.values(targets)) separate(player,target,.84);
    for(let pass=0;pass<2;pass++) for(const wall of obstacles) resolveWall(player,wall);
    player.x=clamp(player.x,-limits[0],limits[0]); player.z=clamp(player.z,-limits[1],limits[1]);
  }
}

function hurtSide(room,side,attacker){
  room.hp[side]--;
  if (!room.hp[side]) {room.winner=attacker; room.phase='result'; room.activityAt=Date.now();}
}
function impacts(room, ball) {
  const {obstacles, targets} = worlds[room.mapId];
  for (const player of room.players.values()) {
    if (!online(player) || player.side===ball.side) continue;
    if (Math.hypot(ball.x-player.x,ball.z-player.z)<.48 && ball.y>0 && ball.y<(player.crouch?1:1.62)+BALL_RADIUS) {
      if (!player.invulnerable) {
        player.stun=.45; player.invulnerable=1.25; player.hit++;
        if(room.mode==='duel') hurtSide(room,player.side,ball.side);
      }
      return true;
    }
  }
  const side = opposing(ball.side), target=targets[side];
  if (room.mode!=='duel' && BODY.some(([y,r]) => Math.hypot(ball.x-target.x,ball.y-y,ball.z-target.z)<r+BALL_RADIUS)) {
    hurtSide(room,side,ball.side);
    return true;
  }
  return ball.y<BALL_RADIUS || obstacles.some(o =>
    ball.y<o.h+BALL_RADIUS && ball.x>o.minX-BALL_RADIUS && ball.x<o.maxX+BALL_RADIUS &&
    ball.z>o.minZ-BALL_RADIUS && ball.z<o.maxZ+BALL_RADIUS);
}

function moveBalls(room) {
  const substep=DT/3;
  for (let i=room.balls.length-1; i>=0; i--) {
    const ball=room.balls[i];
    ball.age+=DT;
    let dead=ball.age>6;
    for (let n=0;n<3 && !dead;n++) {
      ball.vy-=9.8*substep;
      ball.x+=ball.vx*substep; ball.y+=ball.vy*substep; ball.z+=ball.vz*substep;
      dead=impacts(room,ball);
      if (room.phase==='result') {room.balls=[]; return;}
    }
    if (dead) room.balls.splice(i,1);
  }
}

function snapshot(room) {
  return {
    code:room.code, mode:room.mode, mapId:room.mapId, targets:worlds[room.mapId].targets, capacity:room.capacity, phase:room.phase, host:room.host, round:room.round, winner:room.winner, hp:room.hp,
    waiting:room.phase==='play' && waitingForPlayer(room),
    players:[...room.players.values()].map(p => ({
      id:p.id,name:p.name,side:p.side,bot:Boolean(p.bot),connected:online(p),x:p.x,z:p.z,yaw:p.yaw,pitch:p.pitch,
      ammo:p.ammo,crouch:p.crouch,gathering:p.gathering,gatherTime:p.gatherTime,throwAnim:p.throwAnim,shot:p.shot,hit:p.hit,
    })),
    balls:room.balls.map(({id,x,y,z})=>({id,x,y,z})),
  };
}

function broadcast(room) {
  const message = JSON.stringify({type:'state', state:snapshot(room)});
  for (const player of people(room)) {
    const socket = player.socket;
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 32768) socket.send(message);
  }
}

function removePlayer(room, player) {
  room.players.delete(player.id);
  if (room.phase === 'play') {
    room.phase = 'result';
    room.winner = 'interrupted';
    room.balls = [];
  }
  room.activityAt = Date.now();
  broadcast(room);
}

const ROOM_CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{8}$/;
const MAX_ROOMS = 32;
const ROOM_IDLE_MS = 30 * 60 * 1000;

function createServer({publicOrigin = ''} = {}) {
  const rooms = new Map();
  function closeRoom(room, code, reason) {
    rooms.delete(room.code);
    const notice = JSON.stringify({type:'room_closed', code});
    for (const player of people(room)) {
      const socket = player.socket;
      player.socket = null;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(notice);
        socket.close(code, reason);
      }
    }
  }

  const html = fs.readFileSync(path.join(__dirname, 'index.html'));
  const server = http.createServer((request, response) => {
    const pathname = request.url.split('?')[0];
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (request.method === 'GET' && pathname === '/healthz') {
      response.writeHead(200, {'Content-Type':'text/plain; charset=utf-8'}).end('ok');
    } else if (request.method === 'GET' && ['/', '/snowball-alley.html'].includes(pathname)) {
      response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(html);
    } else {
      response.writeHead(404).end();
    }
  });
  const wss = new WebSocketServer({
    noServer:true, maxPayload:4096, maxFragments:32, maxBufferedChunks:32, perMessageDeflate:false,
  });

  const winterUpgrade = winterServer(server, publicOrigin);
  server.on('upgrade', (request, socket, head) => {
    if (request.url === '/winter') return winterUpgrade(request,socket,head);
    const port = server.address().port;
    const origins = publicOrigin ? [publicOrigin] : ['http://127.0.0.1:' + port, 'http://localhost:' + port];
    if (request.url !== '/ws' || !origins.includes(request.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    if (wss.clients.size >= MAX_ROOMS * 5) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, client => wss.emit('connection', client));
  });

  let admissionWindow = 0, admissionCount = 0;
  wss.on('connection', socket => {
    let room, player;
    let lastPong = Date.now(), inputWindow = lastPong, messageCount = 0;
    const admissionTimer = setTimeout(() => socket.close(1008, 'Join timeout'), 10000);
    const heartbeat = setInterval(() => {
      if (Date.now() - lastPong > 9500) socket.terminate();
      else if (socket.readyState === WebSocket.OPEN) socket.ping();
    }, 5000);
    const reply = message => socket.send(JSON.stringify(message));
    const reject = (code, message) => reply({type:'error', code, message});

    function attach(nextRoom, nextPlayer) {
      room = nextRoom;
      player = nextPlayer;
      const previous = player.socket;
      player.socket = socket;
      player.input = freshInput();
      player.inputAt = 0;
      player.shotUntil = 0;
      room.activityAt = Date.now();
      clearTimeout(admissionTimer);
      if (previous) previous.close(4001, 'Seat resumed elsewhere');
      reply({type:'seat', seat:{code:room.code, id:player.id, token:player.token}});
      broadcast(room);
    }

    socket.on('error', () => {});
    socket.on('pong', () => { lastPong = Date.now(); });
    socket.on('close', () => {
      clearTimeout(admissionTimer);
      clearInterval(heartbeat);
      if (!player || player.socket !== socket) return;
      player.socket = null;
      player.disconnectedAt = Date.now();
      for (const member of people(room)) {
        member.input = freshInput();
        member.inputAt = 0;
        member.shotUntil = 0;
      }
      broadcast(room);
    });

    socket.on('message', (raw, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      if (now - inputWindow >= 1000) {
        inputWindow = now;
        messageCount = 0;
      }
      if (++messageCount > 60) {
        socket.close(1008, 'Message limit');
        return;
      }
      let data;
      try { if (!binary) data = JSON.parse(raw.toString()); } catch {}
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return reject('invalid', '요청 형식을 확인해 주세요.');
      }

      if (!player) {
        if (now - admissionWindow >= 10000) {
          admissionWindow = now;
          admissionCount = 0;
        }
        if (++admissionCount > 120) return reject('busy', '잠시 후 다시 연결해 주세요.');
        if (data.type === 'resume') {
          const seat = data.seat;
          const existing = rooms.get(seat?.code);
          const member = existing?.players.get(seat?.id);
          if (!member || member.bot || member.token !== seat.token ||
              (!member.socket && now - member.disconnectedAt > LOST_SEAT_MS)) {
            return reject('expired', '이전 방을 찾을 수 없어요. 다시 입장해 주세요.');
          }
          attach(existing, member);
          return;
        }

        let nextRoom;
        if (data.type === 'create' && typeof data.mode === 'string' && Object.hasOwn(modes, data.mode)) {
          if (!validMap(data.mapId)) return reject('invalid_map', '경기장을 선택해 주세요.');
          if (rooms.size >= MAX_ROOMS) return reject('busy', '지금은 새 방을 열 수 없어요.');
          let code;
          do { code = Array.from({length:8}, () => ALPHABET[randomInt(ALPHABET.length)]).join(''); }
          while (rooms.has(code));
          const mode = data.mode;
          nextRoom = {code, mode, mapId:data.mapId, capacity:modes[mode], host:null, players:new Map(), phase:'lobby',
            round:0, winner:null, hp:{blue:3, red:3}, ballId:0, balls:[], activityAt:now};
          if (mode === 'coop') for (let i = 0; i < 2; i++) {
            const id = 'bot-' + i;
            nextRoom.players.set(id, {id, bot:true, botIndex:i, side:'red', name:'컴퓨터 ' + (i + 1)});
          }
          rooms.set(code, nextRoom);
        } else if (data.type === 'join') {
          const code = typeof data.code === 'string' ? data.code.trim().toUpperCase() : '';
          nextRoom = ROOM_CODE.test(code) ? rooms.get(code) : null;
          if (!nextRoom) return reject('not_found', '방 코드가 맞는지 확인해 주세요.');
        } else {
          return reject('invalid', '경기 방식을 확인해 주세요.');
        }

        const members = people(nextRoom);
        if (members.length >= nextRoom.capacity) return reject('full', '방의 자리가 모두 찼어요.');
        if (nextRoom.phase === 'play') return reject('in_play', '경기가 진행 중이에요.');
        const blue = members.filter(member => member.side === 'blue').length;
        const name = (typeof data.name === 'string' ? data.name.trim() : '').slice(0, 14) || '참가자 ' + (members.length + 1);
        const nextPlayer = {id:randomBytes(6).toString('hex'), token:randomBytes(18).toString('hex'), name,
          side:nextRoom.mode === 'coop' || blue <= members.length - blue ? 'blue' : 'red',
          socket:null, fire:0};
        nextRoom.players.set(nextPlayer.id, nextPlayer);
        nextRoom.host ??= nextPlayer.id;
        attach(nextRoom, nextPlayer);
        return;
      }

      if (player.socket !== socket) return;
      if (data.type === 'map') {
        if (player.id !== room.host) return reject('not_host', '방장만 경기장을 바꿀 수 있어요.');
        if (room.phase === 'play') return reject('in_play', '경기가 끝나면 경기장을 바꿀 수 있어요.');
        if (!validMap(data.mapId)) return reject('invalid_map', '경기장을 선택해 주세요.');
        room.mapId = data.mapId;
        room.activityAt = now;
        broadcast(room);
      } else if (data.type === 'start') {
        if (player.id !== room.host) return reject('not_host', '방장만 경기를 시작할 수 있어요.');
        const members = people(room);
        if (room.phase === 'play' || members.length !== room.capacity || waitingForPlayer(room)) {
          return reject('not_ready', '참가자가 모두 접속하면 시작할 수 있어요.');
        }
        begin(room);
        room.activityAt = now;
        broadcast(room);
      } else if (data.type === 'leave') {
        player.socket = null;
        if (player.id === room.host) closeRoom(room, 4003, 'Host left');
        else removePlayer(room, player);
        socket.close(1000);
      } else if (data.type === 'input') {
        if (room.phase !== 'play' || waitingForPlayer(room) || data.round !== room.round) return;
        player.input = {mx:clamp(finite(data.mx), -1, 1), my:clamp(finite(data.my), -1, 1),
          crouch:data.crouch === true, gather:data.gather === true, run:data.run === true};
        player.yaw = finite(data.yaw, player.yaw) % (2 * Math.PI);
        player.pitch = clamp(finite(data.pitch, player.pitch), -.12, 1.25);
        player.inputAt = now;
        if (Number.isSafeInteger(data.fire) && data.fire > player.fire) {
          player.fire = data.fire;
          player.shotUntil = now + 200;
        }
      } else {
        reject('invalid', '요청 형식을 확인해 주세요.');
      }
    });
  });

  let tick = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      const host = room.players.get(room.host);
      if (!host.socket && now - host.disconnectedAt > LOST_SEAT_MS) {
        closeRoom(room, 4003, 'Host left');
        continue;
      }
      for (const player of people(room)) {
        if (!player.socket && now - player.disconnectedAt > LOST_SEAT_MS) removePlayer(room, player);
      }
      if (room.phase !== 'play' && now - room.activityAt > ROOM_IDLE_MS) {
        closeRoom(room, 4002, 'Room closed');
        continue;
      }
      if (room.phase === 'play') {
        if (!waitingForPlayer(room)) {
          movePlayers(room, now);
          moveBalls(room);
        }
        if (tick % 2 === 0 || room.phase === 'result') broadcast(room);
      } else if (tick % 40 === 0) {
        broadcast(room);
      }
    }
    tick++;
  }, DT * 1000);
  timer.unref();
  server.once('close', () => {
    clearInterval(timer);
    for (const socket of wss.clients) socket.terminate();
    wss.close();
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8765);
  const configured = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
  const origin = configured ? new URL(configured) : null;
  if (origin && origin.protocol !== 'https:') throw new Error('PUBLIC_ORIGIN must use https://');
  const server = createServer({publicOrigin:origin?.origin});
  server.listen(port, origin ? '0.0.0.0' : '127.0.0.1', () => {
    console.log('Snowball Alley: ' + (origin?.origin ?? 'http://127.0.0.1:' + port));
  });
}

module.exports = {createServer};

// 골목 눈싸움 2 전용. 1편과 세션·상태를 공유하지 않는다.
function winterServer(server,publicOrigin){
 const io=new WebSocketServer({noServer:true,maxPayload:1536,perMessageDeflate:false,maxFragments:12});
 const rooms=new Map();
 const blocks=[
  [-27,-15,11,13,3.6],[-11,-4,12,14,3.2],[-9,-4,23,26,3.6],[6,13,23,26,4],
  [12,20,-6,-3,3.3],[-12,-2,-19,-16,3.7],[6,13,-25,-22,3.4],[-29,-24,-21,-16,3.3],
  [-88,88,-85,-84,1.3],[-88,88,84,85,1.3],[-88,-87,-84,84,1.3],[87,88,-84,84,1.3],
  [-10,-6,15.75,16.25,1.15],[-4,-1,21.75,22.25,1.15],[1,6,-1.25,-0.75,1.15],[-21,-15,-14.25,-13.75,1.15],
  [16.7,25.7,-24.9,-23.1,3.5],[-23,-19,-14.3,-11.6,1.6],[25,27,5,13,2.5],[16,18,6,10,2.5],
  [6,9,-16,-14,2.5],[12,15,-16,-14,2.5],[-18.65,-17.35,20.35,21.65,0.75],[17.35,18.65,14.35,15.65,0.75],
  [0.35,1.65,5.35,6.65,0.75],[-9.65,-8.35,6.35,7.65,0.75],[11.35,12.65,-8.65,-7.35,0.75],[-18.65,-17.35,-9.65,-8.35,0.75],
  [-3.65,-2.35,-14.65,-13.35,0.75],[21.35,22.65,-17.65,-16.35,0.75],[-68.65,-67.35,-47.65,-46.35,0.75],[-41.65,-40.35,-70.65,-69.35,0.75],
  [-10.65,-9.35,-47.65,-46.35,0.75],[16.35,17.65,-70.65,-69.35,0.75],[47.35,48.65,-47.65,-46.35,0.75],[74.35,75.65,-70.65,-69.35,0.75],
  [-68.65,-67.35,8.35,9.65,0.75],[-41.65,-40.35,-14.65,-13.35,0.75],[47.35,48.65,8.35,9.65,0.75],[74.35,75.65,-14.65,-13.35,0.75],
  [-68.65,-67.35,64.35,65.65,0.75],[-41.65,-40.35,41.35,42.65,0.75],[-10.65,-9.35,64.35,65.65,0.75],[16.35,17.65,41.35,42.65,0.75],
  [47.35,48.65,64.35,65.65,0.75],[74.35,75.65,41.35,42.65,0.75],[-18.46,-17.54,11.54,12.46,3.4],[-17.46,-16.54,13.54,14.46,3.4],
  [-22.46,-21.54,0.54,1.46,3.4],[-12.46,-11.54,-5.46,-4.54,3.4],[15.54,16.46,11.54,12.46,3.4],[22.54,23.46,16.54,17.46,3.4],
  [15.54,16.46,-17.46,-16.54,3.4],[3.54,4.46,-17.46,-16.54,3.4],[7.54,8.46,8.54,9.46,3.4],[-4.46,-3.54,-4.46,-3.54,3.4],
  [-20.46,-19.54,-17.46,-16.54,3.4],[0.54,1.46,11.54,12.46,3.4],[19.54,20.46,-0.46,0.46,3.4],[-2.46,-1.54,-22.46,-21.54,3.4],
  [25.54,26.46,-6.46,-5.54,3.4],[-62.17,-61.83,-35.67,-35.33,4.5],[-75.28,-74.53,-77.37,-76.63,3.21],[-78.46,-77.54,-56.46,-55.54,3.96],
  [-75.45,-74.35,-35.55,-34.45,4.71],[-54.17,-53.83,-35.67,-35.33,4.5],[-41.47,-40.72,-77.37,-76.63,3.21],[-38.46,-37.54,-56.46,-55.54,3.96],
  [-41.65,-40.55,-35.55,-34.45,4.71],[-81.57,-80.43,-71.57,-70.43,4.86],[-80.39,-79.61,-67.39,-66.61,3.33],[-81.57,-80.43,-41.57,-40.43,4.86],
  [-80.39,-79.61,-45.39,-44.61,3.33],[-35.57,-34.43,-71.57,-70.43,4.86],[-36.39,-35.61,-67.39,-66.61,3.33],[-35.57,-34.43,-41.57,-40.43,4.86],
  [-36.39,-35.61,-45.39,-44.61,3.33],[-4.17,-3.83,-35.67,-35.33,4.5],[-19.18,-18.45,-77.37,-76.63,3.14],[-19.63,-18.53,-56.55,-55.45,4.72],
  [-16.46,-15.54,-35.46,-34.54,3.95],[3.83,4.17,-35.67,-35.33,4.5],[18.45,19.18,-77.37,-76.63,3.14],[18.53,19.63,-56.55,-55.45,4.72],
  [15.54,16.46,-35.46,-34.54,3.95],[-23.57,-22.43,-71.57,-70.43,4.86],[-22.39,-21.61,-67.39,-66.61,3.33],[-23.57,-22.43,-41.57,-40.43,4.86],
  [-22.39,-21.61,-45.39,-44.61,3.33],[22.43,23.57,-71.57,-70.43,4.86],[21.61,22.39,-67.39,-66.61,3.33],[22.43,23.57,-41.57,-40.43,4.86],
  [21.61,22.39,-45.39,-44.61,3.33],[53.83,54.17,-35.67,-35.33,4.5],[37.58,38.47,-77.45,-76.55,3.83],[40.27,41.39,-56.56,-55.44,4.78],
  [40.69,41.44,-35.37,-34.63,3.2],[61.83,62.17,-35.67,-35.33,4.5],[77.53,78.42,-77.45,-76.55,3.83],[74.61,75.73,-56.56,-55.44,4.78],
  [74.56,75.31,-35.37,-34.63,3.2],[34.43,35.57,-71.57,-70.43,4.86],[35.61,36.39,-67.39,-66.61,3.33],[34.43,35.57,-41.57,-40.43,4.86],
  [35.61,36.39,-45.39,-44.61,3.33],[80.43,81.57,-71.57,-70.43,4.86],[79.61,80.39,-67.39,-66.61,3.33],[80.43,81.57,-41.57,-40.43,4.86],
  [79.61,80.39,-45.39,-44.61,3.33],[-62.17,-61.83,20.33,20.67,4.5],[-77.86,-76.78,-21.54,-20.46,4.64],[-74.5,-73.54,-0.48,0.48,4.09],
  [-77.22,-76.48,20.63,21.37,3.14],[-54.17,-53.83,20.33,20.67,4.5],[-39.22,-38.14,-21.54,-20.46,4.64],[-42.46,-41.5,-0.48,0.48,4.09],
  [-39.52,-38.78,20.63,21.37,3.14],[-81.57,-80.43,-15.57,-14.43,4.86],[-80.39,-79.61,-11.39,-10.61,3.33],[-81.57,-80.43,14.43,15.57,4.86],
  [-80.39,-79.61,10.61,11.39,3.33],[-35.57,-34.43,-15.57,-14.43,4.86],[-36.39,-35.61,-11.39,-10.61,3.33],[-35.57,-34.43,14.43,15.57,4.86],
  [-36.39,-35.61,10.61,11.39,3.33],[53.83,54.17,20.33,20.67,4.5],[41.42,42.41,-21.49,-20.51,4.22],[39.07,39.79,-0.36,0.36,3.1],
  [38.16,39.25,20.46,21.54,4.65],[61.83,62.17,20.33,20.67,4.5],[73.59,74.58,-21.49,-20.51,4.22],[76.21,76.93,-0.36,0.36,3.1],
  [76.75,77.84,20.46,21.54,4.65],[34.43,35.57,-15.57,-14.43,4.86],[35.61,36.39,-11.39,-10.61,3.33],[34.43,35.57,14.43,15.57,4.86],
  [35.61,36.39,10.61,11.39,3.33],[80.43,81.57,-15.57,-14.43,4.86],[79.61,80.39,-11.39,-10.61,3.33],[80.43,81.57,14.43,15.57,4.86],
  [79.61,80.39,10.61,11.39,3.33],[-62.17,-61.83,76.33,76.67,4.5],[-74.87,-74.09,34.61,35.39,3.37],[-78.35,-77.49,55.57,56.43,3.71],
  [-75.98,-74.85,76.44,77.56,4.82],[-54.17,-53.83,76.33,76.67,4.5],[-41.91,-41.13,34.61,35.39,3.37],[-38.51,-37.65,55.57,56.43,3.71],
  [-41.15,-40.02,76.44,77.56,4.82],[-81.57,-80.43,40.43,41.57,4.86],[-80.39,-79.61,44.61,45.39,3.33],[-81.57,-80.43,70.43,71.57,4.86],
  [-80.39,-79.61,66.61,67.39,3.33],[-35.57,-34.43,40.43,41.57,4.86],[-36.39,-35.61,44.61,45.39,3.33],[-35.57,-34.43,70.43,71.57,4.86],
  [-36.39,-35.61,66.61,67.39,3.33],[-4.17,-3.83,76.33,76.67,4.5],[-18.63,-17.92,34.64,35.36,3.07],[-20.04,-18.98,55.47,56.53,4.55],
  [-16.57,-15.58,76.51,77.49,4.2],[3.83,4.17,76.33,76.67,4.5],[17.92,18.63,34.64,35.36,3.07],[18.98,20.04,55.47,56.53,4.55],
  [15.58,16.57,76.51,77.49,4.2],[-23.57,-22.43,40.43,41.57,4.86],[-22.39,-21.61,44.61,45.39,3.33],[-23.57,-22.43,70.43,71.57,4.86],
  [-22.39,-21.61,66.61,67.39,3.33],[22.43,23.57,40.43,41.57,4.86],[21.61,22.39,44.61,45.39,3.33],[22.43,23.57,70.43,71.57,4.86],
  [21.61,22.39,66.61,67.39,3.33],[53.83,54.17,76.33,76.67,4.5],[37.77,38.6,34.58,35.42,3.58],[39.73,40.86,55.43,56.57,4.85],
  [41.1,41.89,76.61,77.39,3.36],[61.83,62.17,76.33,76.67,4.5],[77.4,78.23,34.58,35.42,3.58],[75.14,76.27,55.43,56.57,4.85],
  [74.11,74.9,76.61,77.39,3.36],[34.43,35.57,40.43,41.57,4.86],[35.61,36.39,44.61,45.39,3.33],[34.43,35.57,70.43,71.57,4.86],
  [35.61,36.39,66.61,67.39,3.33],[80.43,81.57,40.43,41.57,4.86],[79.61,80.39,44.61,45.39,3.33],[80.43,81.57,70.43,71.57,4.86],
  [79.61,80.39,66.61,67.39,3.33],[-52.81,-51.72,-62.66,-61.57,4.65],[-67.44,-66.11,-56.08,-54.74,5.71],[-51.66,-50.09,-51.03,-49.45,6.76],
  [-64.31,-63.23,-48.51,-47.42,4.65],[-48.5,-47.17,-58.72,-57.39,5.71],[-67.98,-66.41,-62.31,-60.74,6.76],[-53.19,-52.1,-66.59,-65.5,4.65],
  [-69.96,-68.63,-52.79,-51.45,5.71],[-47.46,-45.89,-51.94,-50.36,6.76],[-63.46,-62.62,-67.85,-67.01,3.6],[-46.6,-45.27,-62.67,-61.34,5.71],
  [-72.21,-70.63,-60.51,-58.93,6.76],[-71.09,-69.76,-48.29,-46.95,5.71],[-43.4,-41.83,-54.65,-53.07,6.76],[-68.39,-67.55,-68.43,-67.59,3.6],
  [-46.35,-45.02,-67.59,-66.26,5.71],[-75.92,-74.34,-56.92,-55.34,6.76],[-40.22,-38.64,-59.07,-57.5,6.76],[-73.93,-73.09,-67.15,-66.31,3.6],
  [-48.15,-46.82,-72.88,-71.55,5.71],[-78.4,-76.82,-51.73,-50.16,6.76],[-40.14,-39.3,-47.1,-46.26,3.6],[-65.38,-64.3,-75.66,-74.58,4.65],
  [-67.46,-66.13,-37.89,-36.55,5.71],[-38.6,-37.03,-64.9,-63.33,6.76],[-79.33,-78.49,-63.81,-62.97,3.6],[-48.36,-47.27,-37.16,-36.07,4.65],
  [-52.15,-50.82,-77.83,-76.5,5.71],[-35.11,-34.27,-51.48,-50.64,3.6],[-72.26,-71.18,-75.66,-74.57,4.65],[-64.49,-61.11,-59.69,-56.31,2.9],
  [-59.69,-56.31,-62.69,-59.31,2.9],[-54.89,-51.51,-59.69,-56.31,2.9],[-5.81,-2.39,-62.71,-59.29,7.45],[-12.51,-9.09,-65.71,-62.29,5.6],
  [-10.5,-4.1,-63,-61.2,3.52],[2.39,5.81,-62.71,-59.29,7.45],[9.09,12.51,-65.71,-62.29,5.6],[4.1,10.5,-63,-61.2,3.52],
  [-10,10,-73.35,-70.65,4.26],[46.36,51.64,-78.76,-75.24,4.31],[64.36,69.64,-78.76,-75.24,4.31],[-72.24,-65.76,-18.16,-13.84,5.29],
  [-72.24,-65.76,-8.16,-3.84,5.29],[-72.24,-65.76,1.84,6.16,5.29],[-50.24,-43.76,-18.16,-13.84,5.29],[-50.24,-43.76,-8.16,-3.84,5.29],
  [-50.24,-43.76,1.84,6.16,5.29],[-61.96,-54.04,-11.64,-6.36,6.47],[48.5,53.5,-16.31,-13.69,3.05],[48.5,53.5,-9.31,-6.69,3.05],
  [48.5,53.5,-2.31,0.31,3.05],[48.5,53.5,4.69,7.31,3.05],[62.5,67.5,-16.31,-13.69,3.05],[62.5,67.5,-9.31,-6.69,3.05],
  [62.5,67.5,-2.31,0.31,3.05],[62.5,67.5,4.69,7.31,3.05],[-60.85,-55.15,47.5,52.5,8],[-67.2,-64.8,52.8,55.2,2.61],
  [-71.3,-68.9,57.8,60.2,2.61],[-75.4,-73,52.8,55.2,2.61],[-79.5,-77.1,57.8,60.2,2.61],[-51.2,-48.8,52.8,55.2,2.61],
  [-47.1,-44.7,57.8,60.2,2.61],[-43,-40.6,52.8,55.2,2.61],[-38.9,-36.5,57.8,60.2,2.61],[-2.06,2.06,49.94,54.06,8.8],
  [-15.33,-9.87,40.18,43.82,4.46],[-9.03,-3.57,40.18,43.82,4.46],[3.57,9.03,40.18,43.82,4.46],[9.87,15.33,40.18,43.82,4.46],
  [55.42,60.59,48.11,53.89,6.71],[48.56,50.74,54.99,57.43,2.83],[46.02,48.2,50.89,53.33,2.83],[46.91,49.1,46.44,48.88,2.83],
  [50.97,53.15,43.05,45.48,2.83],[56.91,59.09,41.78,44.22,2.83],[62.85,65.03,43.05,45.48,2.83],[66.9,69.09,46.44,48.88,2.83],
  [67.8,69.98,50.89,53.33,2.83],[65.26,67.44,54.99,57.43,2.83],[51.23,52.77,57.14,58.86,2],[63.23,64.77,57.14,58.86,2]
 ]; // winter 지형의 x 최소·최대, z 최소·최대, 높이
 const tracks={sled:[[-30,61],[-32,51],[-29,40],[-32,30],[-30,20],[-32,9],[-29,-2],[-31,-13]],
  skate:[[58,-55],[65,-60],[61,-66],[53,-65],[49,-60],[52,-55],[58,-52]]};
 const modes=['town','battle','team','fort','sled','skate','show'];
 const send=(s,m)=>{if(s?.readyState===1&&s.bufferedAmount<100000)s.send(JSON.stringify(m))};
 const list=r=>[...r.members.values()];
 function all(r,m){const v=JSON.stringify(m);for(const p of r.members.values())if(p.s?.readyState===1&&p.s.bufferedAmount<100000)p.s.send(v)}
 const err=(p,msg)=>send(p.s,{t:'notice',msg});
 const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
 const ice=(x,z)=>((x+16)/3.4)**2+((z-2)/3.25)**2<1||((x-58)/15)**2+((z+60)/11)**2<1;
 const inside=(o,x,z,r)=>x>o[0]-r&&x<o[1]+r&&z>o[2]-r&&z<o[3]+r;
 const open=r=>['town','fort'].includes(r.mode);
 const playing=r=>r.end>0&&!r.result;
 const men=r=>open(r)?r.snow:r.mode==='show'?r.entries:[];
 function info(r){
  return {t:'info',code:r.code,host:r.host,cap:r.cap,mode:r.mode,round:r.round,size:r.size,track:tracks[r.mode],result:r.result,
   people:list(r).map(p=>({id:p.id,name:p.name,side:p.side,live:!!p.s,look:p.look,coat:p.coat})),snow:men(r),walls:open(r)?r.walls:[],vote:r.vote,
   votes:r.vote?list(r).filter(p=>p.vote).length:0};
 }
 function sync(r){all(r,info(r))}
 // 식탁은 동네 놀이에서만 사용한다. 남은 양과 동작만 현재 방에 전하고 주문은 저장하지 않는다.
 const tables=Array.from({length:8},(_,i)=>({x:i<4?55.04:60.96,z:-15+i%4*7}));
 const tableAt=p=>tables.findIndex(q=>Math.abs(p.z-q.z)<.02&&Math.abs(Math.abs(p.x-q.x)-.541)<.02);
 const diningArea=(x,z,dx,dz)=>tables.some(q=>Math.abs(x-q.x)<1.31+dx&&z-q.z>-.46-dz&&z-q.z<1.38+dz);
 const occupied=(r,p,m)=>list(r).some(o=>p!==o&&o.s&&dist(o,m)<.25);
 function menuState(m){
  const v=m.tray;
  if(!m.duck||!Array.isArray(v)||v.length!==6||!v.every(Number.isInteger))return null;
  const [food,drink,sips,extra,act,frame]=v;
  if(food<0||food>3||!(drink===-1||drink>=8&&drink<=12)||sips<0||sips>3||
    !(extra===-1||extra>=8&&extra<=11)||act<0||act>2||frame<0||frame>30)return null;
  return v
 }
 function warp(p,x,z,yaw=0){
  p.tray=null;p.duck=false;p.pack=false;
  Object.assign(p,{x,z,yaw,credit:1.3,stamp:Date.now()});
  send(p.s,{t:'warp',x,z,yaw})
 }
 function place(r,p,i){
  if(r.mode==='team'){p.side=i%2+1;return warp(p,Math.floor(i/2)*1.7-(r.size-1)*.85,p.side===1?9:-9,p.side===1?0:Math.PI)}
  p.side=0;
  if(r.mode==='battle'){const a=2*Math.PI*i/r.members.size;return warp(p,Math.sin(a)*6,Math.cos(a)*8,a)}
  if(r.mode==='sled')return warp(p,-32+i%5,70+Math.floor(i/5)*1.2);
  if(r.mode==='skate')return warp(p,56+i%5,-50+Math.floor(i/5)*1.2);
  if(r.mode==='show')return warp(p,-34+i%5*3.6,32+Math.floor(i/5)*19);
  for(let j=0;j<100;j++){
   const x=j<10?[-21,-24.6,-14.5,-28,-11.8][j%5]:-21+Math.sin(j*2.4)*Math.sqrt(j)*1.32;
   const z=j<10?21+5*Math.floor(j/5):21+Math.cos(j*2.4)*Math.sqrt(j)*1.32;
   if(Math.abs(z)<27&&!blocks.some(o=>inside(o,x,z,.6))&&!r.walls.some(w=>inside(w.box,x,z,.6))&&
     !r.snow.some(f=>dist(f,{x,z})<1.6)&&!list(r).some(a=>a!==p&&dist(a,{x,z})<2.45))return warp(p,x,z)
  }
  warp(p,0,0)
 }
 function finish(r,result){r.result=result;r.balls=[];sync(r)}
 function tally(r){
  const count=r.entries.map(f=>[list(r).filter(p=>p.vote===f.id).length,r.members.get(f.owner)?.name||'눈친구']).sort((a,b)=>b[0]-a[0]);
  const best=count[0]?.[0];
  finish(r,best?'인기상 · '+count.filter(a=>a[0]===best).map(a=>a[1]).join(' · ')+' ('+best+'표)':'눈사람 전시가 끝났어요')
 }
 function judge(r){
  if(r.entries.length<2)return finish(r,'출품작이 두 개 이상 필요해요');
  r.vote=true;r.end=Date.now()+45000;sync(r)
 }
 function start(r,mode,size){
  r.mode=mode;r.size=size;r.round++;r.result='';r.vote=false;r.entries=[];r.balls=[];r.total=[0,0];
  r.begin=Date.now()+(open(r)?0:3200);r.end=open(r)?0:r.begin+(mode==='show'?120000:90000);
  list(r).forEach((p,i)=>{
   Object.assign(p,{score:0,vote:null,shield:0,cool:0,emote:0,ammo:5,next:0});
   place(r,p,i)
  });
  sync(r)
 }
 function command(r,p,m,now){
  const mode=r.mode;
  if(['move','tour'].includes(m.t)&&m.round!=null&&m.round!==r.round)return;
  if(m.t==='move'){
   if(![m.x,m.z,m.yaw].every(Number.isFinite)||now<r.begin||r.result||r.vote)return;
   const d=dist(m,p),speed=mode==='sled'?17:mode==='skate'?13:10;
   p.credit=Math.min(3,p.credit+(now-p.stamp)*speed/1000);p.stamp=now;
   if(d>p.credit+.09||Math.abs(m.x)>86.7||Math.abs(m.z)>83.7||
    (mode==='team'||mode==='battle')&&(Math.abs(m.x)>13||Math.abs(m.z)>13)||
    blocks.some(o=>inside(o,m.x,m.z,0))||open(r)&&r.walls.some(w=>inside(w.box,m.x,m.z,.22))){
    send(p.s,{t:'correct',x:p.x,z:p.z});return
   }
   const atTable=mode==='town'&&tableAt(m)!==-1;
   if(atTable&&occupied(r,p,m)){send(p.s,{t:'correct',x:p.x,z:p.z});return}
   p.tray=atTable?menuState(m):null;
   p.credit=Math.max(0,p.credit-d);p.x=m.x;p.z=m.z;p.yaw=m.yaw%6.2831853;p.duck=!!m.duck;p.pack=!!m.pack;
   if(p.pack&&!ice(p.x,p.z)&&p.ammo<5){if(!p.next)p.next=now+330;if(now>=p.next){p.ammo++;p.next=now+430}}
   else p.next=0;
   if(tracks[mode]){
    const path=tracks[mode],goal=path[p.score];
    if(goal&&Math.hypot(p.x-goal[0],p.z-goal[1])<2.38){
     p.score++;if(p.score===path.length)finish(r,p.name+' 완주! · '+((now-r.begin)/1000).toFixed(1)+'초')
    }
   }
   return
  }
  if(m.t==='mode'){
   if(p.id!==r.host||!modes.includes(m.mode))return;
   if(now<r.switchAt)return err(p,'잠시 후 다시 눌러 주세요.');
   if(!['town','fort'].includes(m.mode)&&list(r).some(o=>!o.s))return err(p,'다시 연결 중인 친구가 있어요.');
   if(m.mode==='team'&&(![2,3,5].includes(m.size)||r.members.size!==m.size*2))return err(p,'양쪽 팀 인원에 맞춰 친구를 초대해 주세요.');
   if(['battle','show'].includes(m.mode)&&r.members.size<2)return err(p,'친구가 한 명 더 필요해요.');
   r.switchAt=now+1200;start(r,m.mode,m.mode==='team'?m.size:0);return
  }
  if(m.t==='feel'&&[1,2,3,4].includes(m.n)&&p.emote<now){
   p.emote=now+1400;all(r,{t:'feel',id:p.id,n:m.n});return
  }
  if(m.t==='tour'&&open(r)&&Number.isFinite(m.x)&&Number.isFinite(m.z)){
   if(mode==='town'&&tableAt(m)!==-1&&occupied(r,p,m)){
    send(p.s,{t:'busy',x:m.x,z:m.z,round:r.round});return
   }
   if(Math.abs(m.x)<86&&Math.abs(m.z)<83&&!blocks.some(o=>inside(o,m.x,m.z,.35))&&!r.walls.some(w=>inside(w.box,m.x,m.z,.4)))warp(p,m.x,m.z);return
  }
  if(m.round!==r.round||now<r.begin||r.result)return;
  if(mode==='show'&&r.vote){
   if(m.t==='vote'&&!p.vote&&r.entries.some(f=>f.owner!==p.id&&f.id===m.id)){
    p.vote=m.id;send(p.s,{t:'voted'});if(list(r).every(o=>o.vote))tally(r);else sync(r)
   }return
  }
  if(m.t==='judge'&&mode==='show'&&p.id===r.host&&r.entries.length>=2){judge(r);return}
  if(m.t==='throw'&&mode!=='show'&&!tracks[mode]&&now>=p.cool&&[m.yaw,m.pitch,m.q].every(Number.isFinite)){
   const a=m.yaw,b=clamp(m.pitch,-.85,1.3),q=clamp(m.q,0,1),v=15*(1-.19*q);
   if(p.ammo<(q?2:1)){send(p.s,{t:'ammo',n:p.ammo});return err(p,'잠시 멈춰 눈을 뭉쳐요.')}
   p.cool=now+265;p.ammo-=q?2:1;
   const ball={id:++r.serial,owner:p.id,x:p.x+.3*(Math.cos(a)-Math.sin(a)),y:1.55,z:p.z-.3*(Math.sin(a)+Math.cos(a)),
    vx:-v*Math.sin(a)*Math.cos(b),vy:v*Math.sin(b),vz:-v*Math.cos(a)*Math.cos(b),radius:.12*(1+.95*q)};
   r.balls.push(ball);all(r,{t:'shot',ball});return
  }
  if(!open(r)&&mode!=='show')return;
  if(p.work>now)return;
  p.work=now+220;
  const pool=men(r),mine=pool.find(f=>f.id===m.id&&f.owner===p.id);
  if(m.t==='delete'&&mine){pool.splice(pool.indexOf(mine),1);sync(r);return}
  if(m.t==='share'&&mine&&open(r)){mine.shared=!mine.shared;sync(r);return}
  if(m.t==='undo'&&open(r)&&p.last&&pool.length<72){
   if(!clearSpot(p.last))return err(p,'원래 자리에 공간이 필요해요.');
   pool.push(p.last);p.last=null;send(p.s,{t:'undo',ok:true});sync(r);return
  }
  function clearSpot(d){
   return Math.abs(d.x)<86&&Math.abs(d.z)<83&&!diningArea(d.x,d.z,.7,.7)&&!ice(d.x,d.z)&&!blocks.some(o=>inside(o,d.x,d.z,.7))&&
    !r.walls.some(w=>inside(w.box,d.x,d.z,.9))&&!pool.some(f=>dist(f,d)<1.96)&&!list(r).some(o=>dist(o,d)<1.15)
  }
  if(m.t==='snow'&&Array.isArray(m.look)&&m.look.length===5&&m.look.every((v,i)=>Number.isInteger(v)&&v>=0&&v<[5,4,5,6,3][i])){
   if(m.id!=null){
    if(!mine||dist(mine,p)>4)return err(p,'내 눈사람 가까이에서 꾸며 주세요.');
    mine.look=m.look;mine.hits=0
   }else{
    if(mode==='show'&&pool.some(f=>f.owner===p.id))return err(p,'한 사람당 한 작품이에요. 가까이에서 다시 꾸며요.');
    if(pool.length>=72||![m.x,m.z,m.angle].every(Number.isFinite)||dist(p,m)>3.8||!clearSpot(m))return err(p,'조금 더 넓은 눈밭에서 만들어 봐요.');
    pool.push({id:++r.serial,x:m.x,z:m.z,angle:m.angle,look:m.look,owner:p.id,hits:0,shared:false})
   }
   sync(r);return
  }
  if(m.t==='wall'&&open(r)){
   const x=p.x-1.7*Math.sin(p.yaw),z=p.z-1.7*Math.cos(p.yaw),side=Math.abs(Math.sin(p.yaw))>.707;
   const w=side?.33:1.28,d=side?1.28:.33,box=[x-w,x+w,z-d,z+d,1.48];
   const near=r.walls.find(f=>f.owner===p.id&&inside(f.box,x,z,.65));
   if(near){r.walls.splice(r.walls.indexOf(near),1);sync(r);return}
   if(r.walls.length>=40||r.walls.filter(f=>f.owner===p.id).length>=10)return err(p,'눈벽은 한 사람 10개, 방마다 40개까지예요.');
   if(Math.abs(x)>85||Math.abs(z)>82||diningArea(x,z,w,d)||ice(x,z)||[...blocks,...r.walls.map(f=>f.box)].some(o=>x+w>o[0]&&x-w<o[1]&&z+d>o[2]&&z-d<o[3])||
    pool.some(f=>inside(box,f.x,f.z,1))||list(r).some(o=>inside(box,o.x,o.z,.55)))return err(p,'눈벽을 쌓을 빈 땅을 찾아요.');
   r.walls.push({id:++r.serial,box,owner:p.id,hp:3});sync(r);
   if(mode==='fort'&&r.walls.length===8)all(r,{t:'notice',msg:'눈벽 8개 완성! 요새를 더 키워 봐요.'})
  }
 }
 function flight(r,b){
  let out=false,target=0;
  const shooter=r.members.get(b.owner),rad=b.radius;
  if(!shooter)return false;
  for(let i=0;i<3&&!out;i++){
   b.vy-=9.8/120;b.x+=b.vx/120;b.y+=b.vy/120;b.z+=b.vz/120;
   out=b.y<rad||blocks.some(o=>b.y<o[4]+rad&&inside(o,b.x,b.z,rad));
   if(out)break;
   if(open(r)){
    const wall=r.walls.find(w=>b.y<(w.hp===1?1.02:w.box[4])+rad&&inside(w.box,b.x,b.z,rad));
    if(wall){
     if(wall.owner===b.owner&&--wall.hp<=0)r.walls.splice(r.walls.indexOf(wall),1);
     sync(r);out=true;break
    }
    const f=r.snow.find(f=>{
     const k=[.69,1,1.3][f.look[4]];
     return dist(b,f)<.64*k+rad&&b.y<[2.53,2.63,2.04,1.76,2.12][f.look[0]]*k*(1-.16*f.hits)+rad
    });
    if(f){
     if(f.owner===b.owner||f.shared){
      if(++f.hits>=3){
       r.snow.splice(r.snow.indexOf(f),1);
       const owner=r.members.get(f.owner);
       if(owner){owner.last={...f,hits:0};send(owner.s,{t:'undo',ok:false})}
      }
      err(shooter,['','두 번 더!','한 번 더!','눈사람이 무너졌어요!'][f.hits]);sync(r)
     }else err(shooter,'친구가 보호 중인 눈사람이에요.');
     out=true;break
    }
   }
   for(const p of r.members.values()){
    if(p===shooter||!p.s||p.side&&p.side===shooter.side||dist(b,p)>.4+rad||b.y>(p.duck||p.pack?1.23:1.88)+rad)continue;
    out=true;
    if(p.shield<Date.now()){
     target=p.id;p.shield=Date.now()+1000;
     if(playing(r)){
      shooter.score++;
      const points=p.side?++r.total[shooter.side-1]:shooter.score;
      if(points>=(p.side?r.size*3:5))finish(r,(p.side?shooter.side===1?'파랑 팀':'빨강 팀':shooter.name)+' 승리! · '+points+'점')
     }
    }break
   }
  }
  if(out)all(r,{t:'pop',id:b.id,x:b.x,y:b.y,z:b.z,target,by:b.owner});
  return !out
 }
 function remove(r,p){
  r.members.delete(p.id);
  if(!r.members.size){rooms.delete(r.code);return}
  if(r.host===p.id)r.host=list(r).find(a=>a.s)?.id||list(r)[0].id;
  if(!open(r)&&!r.result){finish(r,'친구가 나갔어요. 방에서 다시 시작해요.');return}
  sync(r)
 }
 function hello(s,m){
  let r=rooms.get(m.code),p;
  function fail(msg){send(s,{t:'error',msg});s.close()}
  if(m.t==='create'){
   if(rooms.size>=40)return fail('지금은 방이 가득 찼어요.');
   let code;do{code=Array.from({length:8},()=>ALPHABET[randomInt(ALPHABET.length)]).join('')}while(rooms.has(code));
   r={members:new Map(),host:1,serial:0,code,cap:m.cap===10?10:8,mode:'town',round:1,snow:[],walls:[],entries:[],balls:[],begin:0,end:0,total:[0,0],switchAt:0};
   rooms.set(code,r)
  }
  if(!r)return fail('방 코드를 확인해 주세요. 닫힌 방일 수도 있어요.');
  if(m.t==='back'){
   p=list(r).find(a=>a.key===m.key);
   if(!p)return fail('재접속 시간이 지났어요. 방 코드로 다시 입장해 주세요.');
   const prev=p.s;p.s=s;prev?.close()
  }else{
   if(r.members.size>=r.cap)return fail('방이 가득 찼어요.');
   if(!open(r)&&!r.result)return fail('경기 중이에요. 경기가 끝나면 들어올 수 있어요.');
   const name=String(m.name??'').normalize('NFC').replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9]/g,'').slice(0,8);
   if(!name)return fail('한글이나 숫자, 영문으로 별명을 적어요.');
   if(list(r).some(o=>o.name===name))return fail('이미 쓰는 별명이에요. 다른 별명을 골라 주세요.');
   p={name,id:++r.serial,s,key:randomBytes(24).toString('hex'),x:0,z:0,score:0,side:0,cool:0,shield:0,emote:0,ammo:5};
   // 재접속을 기다리는 친구의 모습도 유지한다. 방마다 최대 열 명이다.
   const used=new Set(list(r).map(o=>o.look));
   p.look=Number.isInteger(m.look)&&m.look>=0&&m.look<10?m.look:0;
   while(used.has(p.look))p.look=(p.look+1)%10;
   p.coat=Number.isInteger(m.coat)&&m.coat>=0&&m.coat<=10?m.coat:-1;
   r.members.set(p.id,p);place(r,p,r.members.size-1)
  }
  r.active=Date.now();s.player=p;s.room=r;
  send(s,{t:'welcome',id:p.id,key:p.key,x:p.x,z:p.z,yaw:p.yaw,ammo:p.ammo,undo:!!p.last,voted:!!p.vote,info:info(r)});sync(r)
 }
 io.on('connection',s=>{
  let since=Date.now(),num=0;
  s.alive=true;s.on('pong',()=>s.alive=true);s.on('error',()=>s.terminate());
  const expiry=setTimeout(()=>{if(!s.player)s.close()},10000);
  s.on('close',()=>{clearTimeout(expiry);const p=s.player;if(p?.s===s){p.s=null;p.until=Date.now()+40000;sync(s.room)}});
  s.on('message',(buf,binary)=>{
   const now=Date.now();if(now-since>1000){num=0;since=now}
   if(binary||++num>55)return s.close(1008);
   let m;try{m=JSON.parse(buf)}catch{return s.close(1007)}
   if(!m||typeof m.t!=='string')return;
   const r=s.room,p=s.player;
   if(!p){if(['create','join','back'].includes(m.t)&&s.readyState===1)hello(s,m);return}
   if(p.s!==s||!rooms.has(r.code))return;
   if(m.t==='leave'){p.s=null;remove(r,p);s.close();return}
   if(m.t!=='move'||Math.abs(m.x-p.x)+Math.abs(m.z-p.z)>.03)r.active=now;
   command(r,p,m,now)
  })
 });
 let frame=0;
 const timer=setInterval(()=>{
  frame++;const now=Date.now();
  if(frame%800===0)for(const s of io.clients){if(!s.alive)s.terminate();else{s.alive=false;s.ping()}}
  for(const r of rooms.values()){
   if(now-r.active>1200000){
    rooms.delete(r.code);for(const p of r.members.values()){send(p.s,{t:'error',msg:'20분 동안 움직임이 없어 방을 닫았어요.'});p.s?.close()}continue
   }
   if(frame%40===0)for(const p of list(r))if(!p.s&&now>=p.until)remove(r,p);
   if(playing(r)&&now>=r.end){
    if(r.mode==='show'){if(r.vote)tally(r);else judge(r)}
    else if(tracks[r.mode])finish(r,'시간 종료 · 다시 도전해 봐요!');
    else if(r.mode==='team')finish(r,r.total[0]===r.total[1]?'무승부':(r.total[0]>r.total[1]?'파랑':'빨강')+' 팀 승리!');
    else{const top=Math.max(...list(r).map(p=>p.score)),best=list(r).filter(p=>p.score===top);finish(r,best.length===1?best[0].name+' 승리!':'무승부')}
   }
   if(r.balls.length)r.balls=r.balls.filter(b=>!r.result&&flight(r,b)&&!r.result);
   if(frame%4===0)all(r,{t:'tick',round:r.round,wait:Math.max(0,Math.ceil((r.begin-now)/1000)),left:Math.max(0,Math.ceil((r.end-now)/1000)),total:r.total,
    pos:list(r).map(p=>[p.id,+p.x.toFixed(2),+p.z.toFixed(2),+p.yaw.toFixed(3),p.duck?1:p.pack?2:0,p.score,p.tray||null])})
  }
 },25);timer.unref();
 server.on('close',()=>{clearInterval(timer);for(const s of io.clients)s.terminate();io.close()});
 return (req,s,head)=>{
  const port=server.address().port;
  const origins=publicOrigin?['https://kjelab.kr','https://maehwachem.github.io',publicOrigin]:['http://127.0.0.1:'+port,'http://localhost:'+port];
  const gameOrigin = process.env.WINTER_GAME_ORIGIN;
  if (publicOrigin && gameOrigin?.startsWith('https://')) origins.push(gameOrigin);
  if(!origins.includes(req.headers.origin)||io.clients.size>=160)return s.destroy();
  io.handleUpgrade(req,s,head,c=>io.emit('connection',c))
 }
}
