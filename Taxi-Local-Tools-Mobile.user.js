// ==UserScript==
// @name         Taxi Local Tools (Mobile & Desktop)
// @namespace    local.taxi.devtools
// @version      2.2.2
// @description  Camera, graphics, local NPC formations, local audio and authorized private-session movement tools.
// @match        https://www.tarifas.cab/*
// @match        https://tarifas.cab/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://localhost/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Taxi Local Tools — camera, graphics and local audio utilities.
 * Movement is opt-in for authorized private sessions or localhost.
 * No game entitlement, queue, age verification or multiplayer audio changes.
 */
(() => {
  "use strict";
  if (window.TaxiLocalTools) return;

  const local = ["localhost", "127.0.0.1", "::1"].includes(location.hostname);

  // Device hints, used to pick the smoothest settings.
  const ua = navigator.userAgent || "";
  const isMobile = /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua);
  const isTouch = ("ontouchstart" in window) || (navigator.maxTouchPoints || 0) > 0;
  const prefersReduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const lowGfxDefault = isMobile || (isTouch && Math.min(window.innerWidth, window.innerHeight) < 900) || prefersReduced;

  const STORE = "taxi-local-tools:v1";
  const defaults = {
    third: false, height: 0, distance: 12, cameraHeight: 5,
    length: 1, tall: 1, width: 1, collision: "normal",
    fly: false, flySpeed: 30, wheelStep: 5, privateTesting: false,
    lowGraphics: lowGfxDefault, renderCapEnabled: lowGfxDefault, renderScale: .50,
    showHeight: true, burn: false, soundRepeat: false, soundVolume: .8,
    npcShape: "circle", npcCount: 12, npcRadius: 4, npcFollow: true
  };
  const finite = (v, fallback, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  function load() {
    try {
      const stored=JSON.parse(localStorage.getItem(STORE)||"{}"), result={...defaults};
      for(const k of Object.keys(defaults)) if(Object.hasOwn(stored,k))result[k]=stored[k];
      return result;
    } catch { return {...defaults}; }
  }
  const state = load();
  const bounds = {
    height: [-300, 2000], distance: [3, 300], cameraHeight: [1, 200],
    length: [.1, 10], tall: [.1, 10], width: [.1, 10],
    flySpeed: [1, 300], wheelStep: [.1, 100], renderScale: [.40, 1],
    soundVolume: [0, 1], npcCount: [4,24], npcRadius: [2.5,20]
  };
  for (const [k, [lo, hi]] of Object.entries(bounds)) state[k] = finite(state[k], defaults[k], lo, hi);
  if (!["normal", "cars", "all"].includes(state.collision)) state.collision = "normal";
  if (!["circle","square","dome"].includes(state.npcShape)) state.npcShape = defaults.npcShape;
  state.npcCount = Math.round(state.npcCount);
  state.npcFollow = state.npcFollow !== false;
  state.privateTesting = state.privateTesting === true;
  state.renderCapEnabled = state.renderCapEnabled === true;
  state.lowGraphics = state.lowGraphics === true;
  state.showHeight = state.showHeight !== false;
  state.burn = state.burn === true;
  state.soundRepeat = state.soundRepeat === true;

  const canMove = () => local || state.privateTesting;
  if (!canMove()) { state.fly = false; state.collision = "normal"; state.burn=false; }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch {} }

  const bridge = {};
  let refreshTimer = null;
  let altitudeTimer = null;
  const stopAltitude = () => { clearInterval(altitudeTimer); altitudeTimer = null; };
  const installed = new WeakSet();
  let ui, hostEl = null, open = false, activeTab="camera", mesh, meshGeo, ownerScene, ownerModel, ownerGeometry, lastError = "";
  let waypoint = null, pickingWaypoint = false;
  let mapTaxiFeed = null, playerResultSig = "";
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(STORE + ":destination") || "null"); } catch {}
  const city = () => bridge.city?.x?.id || ({"/":"athens","/thessaloniki":"thessaloniki","/patra":"patra","/larissa":"larissa","/volos":"volos"}[location.pathname] || "");
  const cities = [
    ["athens", "Athens", "/"], ["thessaloniki", "Thessaloniki", "/thessaloniki"],
    ["patra", "Patras", "/patra"], ["larissa", "Larissa", "/larissa"], ["volos", "Volos", "/volos"]
  ];
  const car = () => bridge.car;
  const spots = () => {
    const list = bridge.city?.w?.spawns;
    return Array.isArray(list) ? list.filter(s => Array.isArray(s) && Number.isFinite(s[1]) && Number.isFinite(s[2])) : [];
  };
  const message = (s) => { if (ui) ui.querySelector("#notice").textContent = s; };

  // Graphics: keep UI effects scoped to this menu, and offer the game's own
  // supported quality choice plus a reversible cap on its native render scale.
  function applyGraphics() { hostEl?.classList.toggle("lowg", !!state.lowGraphics); }
  let paceControl=null;
  function installRenderCap(view) {
    const pace=view?.pace;
    if(!pace||typeof pace.rescale!=="function"||paceControl?.pace===pace)return;
    const native=pace.rescale;
    const control={pace,native,prior:null};
    paceControl=control;
    pace.rescale=function(value,...args){
      if(state.renderCapEnabled && Number.isFinite(value)){
        const capped=Math.min(value,state.renderScale);
        if(Math.abs(capped-this.scale)<.001)return;
        return native.call(this,capped,...args);
      }
      return native.call(this,value,...args);
    };
    applyRenderCap();
  }
  function applyRenderCap() {
    const c=paceControl;
    if(!c||!Number.isFinite(c.pace.scale))return;
    if(state.renderCapEnabled){
      if(c.prior===null)c.prior=c.pace.scale;
      // Do not increase resolution when the native adaptive controller already
      // selected a lower one. Resize only when the cap actually changes output.
      const capped=Math.min(c.pace.scale,state.renderScale);
      if(Math.abs(capped-c.pace.scale)>.001)c.native.call(c.pace,capped);
    }else if(c.prior!==null){
      const restore=Math.min(c.prior,Number.isFinite(c.pace.most)?c.pace.most:c.prior);
      c.prior=null;
      if(Math.abs(restore-c.pace.scale)>.001)c.native.call(c.pace,restore);
    }
  }
  function chooseGraphics(automatic=false) {
    const g=bridge.graphics, choices=bridge.graphicsOptions?.CHOICES;
    if(typeof g?.choose!=="function"||!Array.isArray(choices)||!choices.length)
      return message("Waiting for the game's graphics settings.");
    const preset=automatic?null:choices.at(-1);
    message(automatic?"Applying automatic graphics…":"Applying lowest native preset…");
    // This is the game's normal settings callback; it may reload the page.
    g.choose(preset);
    refresh();
  }
  function syncAll() { applyGraphics(); applyRenderCap(); updateSoundUI(); }

  function set(k, value) {
    if (!canMove() && ["fly","collision","burn"].includes(k)) return;
    if (k === "privateTesting") value = value === true;
    if (["third","lowGraphics","renderCapEnabled","showHeight","burn","soundRepeat","fly","npcFollow"].includes(k)) value = value === true;
    if (bounds[k]) value = finite(value, defaults[k], ...bounds[k]);
    if (k === "collision" && !["normal","cars","all"].includes(value)) return;
    if (k === "npcShape" && !["circle","square","dome"].includes(value)) return;
    if (k === "npcCount") value = Math.round(value);
    if (!Object.hasOwn(defaults, k)) return;
    if (state[k] === value) return;
    state[k] = value;
    if (k === "npcFollow" && !value && formationActive) formationAnchor = captureFormationAnchor();
    if (!canMove()) { state.fly = false; state.collision = "normal"; state.burn=false; waypoint = null; pickingWaypoint = false; mapTaxiFeed=null; playerResultSig=""; }
    if (!state.fly) stopAltitude();
    // Keep the extras and the soundboard in step with the new setting.
    if (k === "soundRepeat" && audio) audio.loop = !!state.soundRepeat;
    if (k === "soundVolume" && audio) audio.volume = finite(state.soundVolume, .8, 0, 1);
    if (k === "lowGraphics") applyGraphics();
    if (k === "renderCapEnabled" || k === "renderScale") applyRenderCap();
    if (k === "soundRepeat") updateSoundUI();
    save();
    refresh();
  }

  function go(x, z, h) {
    if (!canMove()) return message("Enable private-session testing first.");
    if (!car()?.place) return message("Waiting for the local car adapter.");
    if (![x,z,h].every(Number.isFinite)) return message("Enter valid X, Z and heading.");
    car().place(x, z, h);
    message("Moved to " + Math.round(x) + ", " + Math.round(z));
    return true;
  }
  // Standalone test waypoint, using the map's own coordinate transform. It
  // never alters GPS entitlements, the route planner, fares or game saves.
  function mapPoint(map, clientX, clientY) {
    const view=map?.view, rect=map?.c?.getBoundingClientRect?.();
    if (!view || !rect || ![view.x,view.z,view.k,rect.left,rect.top,rect.width,rect.height,clientX,clientY].every(Number.isFinite)
        || view.k<=0 || rect.width<=0 || rect.height<=0) return null;
    if(clientX<rect.left||clientX>rect.left+rect.width||clientY<rect.top||clientY>rect.top+rect.height)return null;
    const x=view.x+(clientX-rect.left-rect.width/2)/view.k;
    const z=view.z+(clientY-rect.top-rect.height/2)/view.k;
    return Number.isFinite(x)&&Number.isFinite(z)?{x,z}:null;
  }
  function validWaypoint() { return waypoint?.map===bridge.map && waypoint?.city===city() ? waypoint : null; }
  function startWaypoint() {
    if(!canMove())return message("Enable private-session testing first.");
    const map=bridge.map;
    if(!map?.c||!map?.known||typeof map.toggle!=="function"||typeof map.pin!=="function")
      return message("Waiting for the in-game map adapter.");
    if(map.here)return message("Close the current map dialog first.");
    if(open)show();
    pickingWaypoint=true;
    try {
      if(!map.open)map.toggle(true);
      refresh();
      return true;
    } catch (e) {
      pickingWaypoint=false;
      lastError=String(e.message||e);
      refresh();
      if(!open)show();
      message("Could not open map: "+lastError);
    }
  }
  function clearWaypoint() {
    pickingWaypoint=false; waypoint=null; refresh();
  }
  function goWaypoint() {
    if(!canMove())return message("Enable private-session testing first.");
    const point=validWaypoint();
    if(!point)return message("Select a test waypoint first.");
    if(go(point.x,point.z,Number.isFinite(car()?.h)?car().h:0)){
      pickingWaypoint=false;
      if(bridge.map?.open)bridge.map.toggle(false);
      refresh();
      return true;
    }
  }
  function updateWaypointUI() {
    if(!ui)return;
    const map=bridge.map, point=validWaypoint(), visible=!!(canMove()&&map?.open&&!open&&(pickingWaypoint||point));
    const q=s=>ui.querySelector(s), bar=q("#waypointToolbar"), marker=q("#waypointMarker");
    bar.hidden=!visible;
    marker.hidden=true;
    if(!visible)return;
    setText(q("#waypointPrompt"),pickingWaypoint?"Tap a location on the map":("Waypoint · "+Math.round(point.x)+", "+Math.round(point.z)));
    q("#mapGoWaypoint").disabled=pickingWaypoint||!point;
    q("#mapPickAgain").hidden=pickingWaypoint;
    setText(q("#mapCancelWaypoint"),pickingWaypoint?"Cancel":"Clear");
    if(!point||!map.view||!map.c)return;
    const rect=map.c.getBoundingClientRect(), {x,z,k}=map.view;
    const sx=rect.left+rect.width/2+(point.x-x)*k, sz=rect.top+rect.height/2+(point.z-z)*k;
    if(![sx,sz,k].every(Number.isFinite)||k<=0||sx<rect.left||sx>rect.left+rect.width||sz<rect.top||sz>rect.top+rect.height)return;
    marker.style.left=sx+"px";marker.style.top=sz+"px";marker.hidden=false;
  }
  function installMap(map) {
    if(!map||installed.has(map)||typeof map.pin!=="function"||typeof map.toggle!=="function")return;
    installed.add(map);
    const pin=map.pin, toggleMap=map.toggle, over=map.over, nativeUpdate=map.update;
    map.pin=function(x,y,...args){
      // Game taps already distinguish dragging and multi-touch. Only consume
      // the single tap while the explicit test picker is armed.
      if(canMove()&&pickingWaypoint&&this===bridge.map&&this.open&&!this.here){
        const p=mapPoint(this,x,y);
        if(p){waypoint={...p,city:city(),map:this};pickingWaypoint=false;refresh();return;}
      }
      return pin.call(this,x,y,...args);
    };
    map.toggle=function(...args){
      const result=toggleMap.apply(this,args);
      if(this===bridge.map){if(!this.open)pickingWaypoint=false;refresh();}
      return result;
    };
    if(typeof nativeUpdate==="function")map.update=function(...args){
      const result=nativeUpdate.apply(this,args);
      // The game calls its normal map update with the already-delivered cab
      // collection each frame, even when the map is closed. Retain the live
      // reference for authorized testing; do not make a network request or
      // interfere with the map's own rendering or permissions.
      const cabs=args[0];
      if(this===bridge.map&&canMove()&&cabs&&typeof cabs.values==="function"){
        if(mapTaxiFeed?.map!==this||mapTaxiFeed.cabs!==cabs){
          mapTaxiFeed={map:this,cabs};
        }
      }
      return result;
    };
    if(typeof over==="function")map.over=function(...args){
      const result=over.apply(this,args);
      if(this===bridge.map&&(pickingWaypoint||waypoint))updateWaypointUI();
      return result;
    };
  }
  // Search only the navigation data already loaded by this game instance.
  const normalize = value => String(value ?? "").normalize("NFD")
    .replace(/\p{M}/gu, "").toLowerCase().replace(/ς/g, "σ").trim();
  function streetPoint(nav, edge) {
    if (!edge || !Number.isFinite(edge.len) || edge.len < 2) return null;
    try {
      const [x,z,dx,dz] = nav.at(edge, edge.len * .5, 1);
      const lane = Number(edge.fwd?.at(-1)) || 0;
      const point = [x-dz*lane, z+dx*lane, Math.atan2(dz,dx)];
      return point.every(Number.isFinite) ? point : null;
    } catch { return null; }
  }
  function searchStreets(term) {
    const nav = car()?.nav, query = normalize(term);
    if (!query || !Array.isArray(nav?.names) || !Array.isArray(nav?.edges) || typeof nav.at !== "function") return [];
    const matches = new Map(), nearest = new Map();
    for (let id=1; id<nav.names.length; id++) {
      const entry = nav.names[id];
      const label = Array.isArray(entry) ? entry[0] : entry;
      if (typeof label !== "string") continue;
      const name = normalize(label);
      if (name.includes(query)) matches.set(id, {id,label,rank:name===query?0:name.startsWith(query)?1:2});
    }
    if (!matches.size) return [];
    const c=car();
    for (const edge of nav.edges) {
      if (!edge || !matches.has(edge.name) || edge.cls>=6) continue;
      const point = streetPoint(nav, edge);
      if (!point) continue;
      const dist = Math.hypot(point[0]-c.x,point[1]-c.z);
      const old = nearest.get(edge.name);
      const main=!!edge.main;
      if (!old || (main&&!old.main) || (main===old.main&&dist<old.dist)) nearest.set(edge.name,{...matches.get(edge.name),point,dist,main});
    }
    return [...nearest.values()].sort((a,b)=>a.rank-b.rank||a.dist-b.dist).slice(0,30);
  }
  function goStreet(term, id) {
    if (!canMove()) return message("Enable private-session testing first.");
    // Resolve again against the current map so unloaded coordinates are not reused.
    const result = searchStreets(term).find(s=>s.id===Number(id));
    if (!result) return message("Street segment is no longer loaded. Search again.");
    return go(...result.point);
  }
  // The native map receives the same live cab collection used to draw
  // its markers, including cabs beyond the loaded nearby-traffic range.
  function mapTaxiSource() {
    if(!canMove())return null;
    const map=bridge.map;
    if(mapTaxiFeed&&mapTaxiFeed.map===map)return mapTaxiFeed.cabs;
    return map?.cabs && typeof map.cabs.values==="function" ? map.cabs : null;
  }
  function loadPlayerMap() {
    if(!canMove())return message("Enable private-session testing first.");
    // Kept as a refresh action for compatibility; no map dialog or fetch.
    renderPlayerSearch(true);
    refresh();
    return !!mapTaxiSource();
  }
  function nearbyPlayers(term = "") {
    if(!canMove())return [];
    const c=car();
    if(!c||![c.x,c.z].every(Number.isFinite))return [];
    const map=bridge.map, mapped=mapTaxiSource();
    const query=String(term).trim().replace(/^#/,"");
    const results=new Map();
    const add=(p,source)=>{
      if(!p||p.gone||p.licence==null||![p.x,p.z,p.h].every(Number.isFinite))return;
      if(Array.isArray(p.track)&&p.track.length===0)return;
      const id=String(p.licence);
      if(!/^\d+$/.test(id)||!id.includes(query)||results.has(id))return;
      if(c.licence!=null&&String(c.licence)===id)return;
      const dist=Math.hypot(p.x-c.x,p.z-c.z);
      if(source==="nearby"&&dist>=650)return;
      results.set(id,{id,dist,x:p.x,z:p.z,h:p.h,source});
    };
    // Prefer already loaded taxis when the two collections overlap.
    const others=bridge.traffic?.others;
    if(Array.isArray(others))for(const p of others)add(p,"nearby");
    // Match the native map's visibility filter; do not query hidden data or
    // change the user's map settings, subscription, or server permissions.
    if(mapped)for(const p of mapped.values()){
      if(map.atlas?.only==="mate"&&!map.pals?.has?.(p?.licence))continue;
      add(p,"map");
    }
    // Search all known markers first; cap only the display list for mobile UI.
    return [...results.values()].sort((a,b)=>
      Number(b.id===query)-Number(a.id===query)||a.dist-b.dist).slice(0,50);
  }
  function renderPlayerSearch(force=false) {
    if(!ui||!canMove())return;
    const q=s=>ui.querySelector(s), select=q("#playerResults");
    if(!force&&ui.activeElement===select)return;
    const query=q("#playerQuery").value;
    const results=nearbyPlayers(query);
    const sig=JSON.stringify([query,results.map(p=>[p.id,p.source])]);
    if(force||sig!==playerResultSig){
      const previous=select.value;
      playerResultSig=sig;
      select.replaceChildren(new Option(results.length?"Select taxi":"No matching visible taxis",""));
      for(const p of results)select.append(new Option("Taxi #"+p.id+" · "+Math.round(p.dist)+" m"+(p.source==="map"?" · map":""),p.id));
      if(results.some(p=>p.id===previous))select.value=previous;
      else if(results.length)select.selectedIndex=1;
    }
    if(force)message(results.length?results.length+" matching visible taxis.":
      mapTaxiSource()?"No matching visible taxis.":"Waiting for the game's live taxi feed…");
  }
  function goPlayer(id) {
    if (!canMove()) return message("Enable private-session testing first.");
    const p = nearbyPlayers(String(id)).find(p=>p.id===String(id));
    if (!p) return message("Taxi is no longer nearby or on the map. Search again.");
    return go(p.x-10*Math.cos(p.h),p.z-10*Math.sin(p.h),p.h);
  }

  // ------------------------------------------------------- lobby player buttons
  // Nearby and currently mapped taxis, with private-test travel buttons.
  function lobbyPlayers() {
    if(!canMove())return [];
    return nearbyPlayers().map(p=>({...p,label:"Taxi #"+p.id+(p.source==="map"?" · map":"")}));
  }
  function goPlayerAny(id) { return goPlayer(id); }
  let lobbySig = "";
  function renderLobby() {
    if (!ui) return;
    const el = ui.querySelector("#lobbyList");
    if (!el) return;
    const list = lobbyPlayers();
    const sig = (canMove()?"test:":"locked:")+list.map(p => p.id+":"+p.source).join("|");
    if (sig === lobbySig) return;
    lobbySig = sig;
    if (!list.length) {
      const empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = canMove()?"No taxis visible yet. Waiting for the live taxi feed.":"Enable authorized private-session testing first.";
      el.replaceChildren(empty);
      return;
    }
    el.replaceChildren(...list.map(p => {
      const rowEl = document.createElement("div");
      rowEl.className = "player";
      const name = document.createElement("span");
      name.className = "pname";
      name.textContent = p.label;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary";
      btn.textContent = "Teleport";
      btn.dataset.player = p.id;
      rowEl.append(name, btn);
      return rowEl;
    }));
  }

  // Local soundboard. No voice transport, radio hooks, age-gate control,
  // network upload, or cross-client audio sharing.
  let audio = null, soundUrl = null, soundName = "";
  function ensureAudio() {
    if (!audio) {
      audio = new Audio();
      audio.preload = "metadata";
      audio.addEventListener("ended", updateSoundUI);
      audio.addEventListener("play", updateSoundUI);
      audio.addEventListener("pause", updateSoundUI);
      audio.addEventListener("error",()=>{message("This audio file could not be played.");updateSoundUI();});
    }
    return audio;
  }
  function loadSoundFile(file) {
    if (!file) return;
    if(file.type&&!file.type.startsWith("audio/"))return message("Choose a supported audio file.");
    if(audio)audio.pause();
    if (soundUrl) { try { URL.revokeObjectURL(soundUrl); } catch {} }
    soundUrl = URL.createObjectURL(file);
    soundName = file.name || "sound";
    const a = ensureAudio();
    a.src = soundUrl;
    a.loop = !!state.soundRepeat;
    a.volume = finite(state.soundVolume, .8, 0, 1);
    try { a.currentTime = 0; } catch {}
    message("Loaded sound: " + soundName);
    updateSoundUI();
  }
  function soundPlay() {
    if (!soundUrl) return message("Choose a sound file first.");
    const a = ensureAudio();
    a.loop = !!state.soundRepeat;
    a.volume = finite(state.soundVolume, .8, 0, 1);
    a.play().then(updateSoundUI)
      .catch(() => { message("Tap Play again to allow sound."); });
  }
  function soundPause() {
    if (!audio) return;
    try { audio.pause(); } catch {}
    updateSoundUI();
  }
  function soundStop() {
    if (!audio) return;
    try { audio.pause(); audio.currentTime = 0; } catch {}
    updateSoundUI();
  }
  window.addEventListener("pagehide",()=>{
    disposeFormation();
    if(audio){audio.pause();audio.removeAttribute?.("src");audio.load?.();}
    if(soundUrl){URL.revokeObjectURL(soundUrl);soundUrl=null;soundName="";}
  });
  function updateSoundUI() {
    if (!ui) return;
    const q = s => ui.querySelector(s);
    const status = q("#soundStatus");
    if (status) {
      const playing = !!(audio && !audio.paused && !audio.ended);
      status.textContent = soundUrl
        ? (playing ? "Playing: " : "Loaded: ") + soundName + (state.soundRepeat ? " · repeat on" : "")
        : "No sound loaded";
    }
    const rep = q("#soundRepeat");
    if (rep) rep.setAttribute("aria-pressed", String(!!state.soundRepeat));
  }

  function installCar(c) {
    if (!c || installed.has(c)) return;
    installed.add(c);
    // Physics changes stay off until you ask for them; everything is friendly.
    const update = c.update, box = c.box, collide = c.collide, stay = c.stay;
    let velocity=0, steering=0;
    if(typeof c.place==="function"){
      const place=c.place;
      c.place=function(...args){velocity=steering=0;return place.apply(this,args);};
    }
    if (typeof box === "function") c.box = function (...args) {
      if (canMove() && (state.fly || state.collision === "all" ||
          (state.collision === "cars" && ["car","parked"].includes(args[8])))) return;
      return box.apply(this, args);
    };
    if (typeof collide === "function") c.collide = function (...args) {
      if (canMove() && (state.fly || state.collision === "all")) return;
      return collide.apply(this, args);
    };
    if (typeof stay === "function") c.stay = function (...args) {
      if (canMove() && (state.fly || state.collision === "all")) return;
      return stay.apply(this, args);
    };
    if (typeof update === "function") c.update = function (...args) {
      if (!canMove() || !state.fly) {velocity=steering=0;return update.apply(this,args);}
      const dt=finite(args[0],.016,0,.1), input=args[1];
      const blocked=open||!!bridge.map?.open;
      const gas=blocked?0:finite(input?.gas,0,0,1);
      const brake=blocked?0:finite(input?.brake,0,0,1);
      const turn=blocked?0:finite(input?.steer,0,-1,1);
      const boost=state.burn?1.35:1;
      const target=(gas-brake)*state.flySpeed*boost;
      if(blocked){velocity=steering=0;}
      else {
        // Frame-rate-independent acceleration, responsive braking and smooth steering.
        velocity+=(target-velocity)*(1-Math.exp(-dt*(target===0||Math.sign(target)!==Math.sign(velocity)?24:12)));
        steering+=(turn-steering)*(1-Math.exp(-dt*18));
        if(Math.abs(velocity)<.01)velocity=0;
        if(Math.abs(steering)<.001)steering=0;
      }
      this.h+=steering*dt*1.8;
      const distance=velocity*dt;
      this.x+=Math.cos(this.h)*distance;
      this.z+=Math.sin(this.h)*distance;
      this.v=this.side=this.yaw=0;
      if(Array.isArray(this.hits))this.hits.length=0;
      this.settle?.(dt);
    };
  }
  // Decorative pedestrians are drawn in a separate native instanced mesh.
  // Never insert them into traffic, walkers, encounters, passengers or saves.
  let formationActive = false, formationAnchor = null, formationPool = null;
  let formationScene = null, formationSource = null, formationGeometry = null, formationError = "";
  const formationActors = [];
  function formationReady() {
    const p = bridge.people?.pool, r = bridge.peopleRender;
    return !!(p?.geo && p.mesh?.material && r &&
      [r.look,r.pool,r.place,r.commit].every(f=>typeof f==="function") &&
      bridge.view?.scene && car());
  }
  function captureFormationAnchor() {
    const c=car();
    if (!c || ![c.x,c.z,c.h].every(Number.isFinite)) return null;
    const raised = state.third || (canMove() && state.fly);
    return {x:c.x,z:c.z,h:c.h,y:finite(c.pos?.y,0,-1e6,1e6),lift:raised?state.height:0};
  }
  function disposeFormation() {
    if (formationPool) {
      formationPool.mesh.visible=false;
      formationScene?.remove(formationPool.mesh);
      formationPool.mesh.dispose?.();
      formationPool.geo?.dispose?.();
    }
    formationPool=formationScene=formationSource=formationGeometry=null;
  }
  function spawnFormation() {
    if (!formationReady()) return message("Waiting for the local pedestrian renderer.");
    const anchor=captureFormationAnchor();
    if (!anchor) return message("Waiting for your taxi position.");
    formationActive=true;
    formationAnchor=anchor;
    formationError="";
    message("Local formation enabled.");
    refresh();
    return true;
  }
  function clearFormation() {
    formationActive=false;
    formationAnchor=null;
    formationActors.length=0;
    formationError="";
    disposeFormation();
    refresh();
  }
  function formationOffset(index,count,radius,shape) {
    const t=index/count;
    if(shape==="square") {
      const side=Math.floor(t*4), u=t*4-side;
      const coords=[[-1+2*u,-1],[1,-1+2*u],[1-2*u,1],[-1,1-2*u]][side];
      return [coords[0]*radius,0,coords[1]*radius];
    }
    if(shape==="dome"){
      // Distribute points over the upper hemisphere, keeping them above ground.
      const rise=(index+.5)/count, angle=index*Math.PI*(3-Math.sqrt(5));
      const ring=radius*Math.sqrt(1-rise*rise);
      return [Math.cos(angle)*ring,rise*radius,Math.sin(angle)*ring];
    }
    const a=2*Math.PI*t;
    return [Math.cos(a)*radius,0,Math.sin(a)*radius];
  }
  function renderFormation(view) {
    if (!formationActive || view!==bridge.view) return;
    if (!formationReady() || !view.scene) {
      disposeFormation();
      return;
    }
    const anchor=state.npcFollow?captureFormationAnchor():formationAnchor;
    if (!anchor) return;
    const p=bridge.people, source=p.pool, api=bridge.peopleRender;
    try {
      if(formationPool && (formationScene!==view.scene || formationSource!==source || formationGeometry!==source.geo)) disposeFormation();
      if(!formationPool){
        // The game's pool factory clones the original pedestrian geometry and
        // allocates independent instance attributes, bounded to 24 models.
        formationPool=api.pool(source.geo,source.mesh.material,bounds.npcCount[1]);
        formationPool.mesh.visible=false;
        formationScene=view.scene;formationSource=source;formationGeometry=source.geo;
        formationScene.add(formationPool.mesh);
      }
      if(formationPool.mesh.parent!==view.scene)view.scene.add(formationPool.mesh);
      formationPool.mesh.material=source.mesh.material;
      const count=state.npcCount, radius=state.npcRadius, angle=anchor.h;
      const cos=Math.cos(angle), sin=Math.sin(angle);
      for(let i=0;i<count;i++){
        const [dx,dy,dz]=formationOffset(i,count,radius,state.npcShape);
        const x=anchor.x+dx*cos-dz*sin, z=anchor.z+dx*sin+dz*cos;
        const ground=Number(p.city?.H?.(x,z));
        const base=anchor.lift!==0?anchor.y+anchor.lift:
          Number.isFinite(ground)?ground+.14*!!p.nav?.offRoad?.(x,z):anchor.y;
        const actor=formationActors[i]??(formationActors[i]={
          look:api.look(),h:0,x:0,z:0,stride:0,phase:0,wave:0,umbrella:false
        });
        actor.x=x;actor.z=z;actor.h=Math.atan2(anchor.z-z,anchor.x-x);
        api.place(formationPool,i,actor,base+dy);
      }
      api.commit(formationPool,count);
      formationError="";
    }catch(e){
      // A changed game build must not break normal gameplay or retry endlessly.
      formationActive=false;
      formationError="Formation renderer unavailable: "+String(e.message||e);
      disposeFormation();
    }
  }

  // Keep the exterior in the active world scene, separate from the traffic
  // pool. The pool's instance count and buffers belong to the native renderer.
  function disposeExterior() {
    if (mesh) {
      mesh.visible = false;
      ownerScene?.remove(mesh);
      mesh.dispose?.();
      meshGeo?.dispose();
    }
    mesh = meshGeo = ownerScene = ownerModel = ownerGeometry = undefined;
  }
  function buildMesh(view) {
    const model = bridge.model || bridge.traffic?.pools?.[0]?.list?.[0];
    const source = model?.mesh, geometry = model?.geo || source?.geometry;
    if (!geometry || !source || !source.material || !view.scene) {
      disposeExterior();
      return null;
    }
    if (mesh && (ownerScene !== view.scene || ownerModel !== source || ownerGeometry !== geometry)) {
      disposeExterior();
    }
    if (mesh) {
      // The native renderer may detach objects or replace materials on a reload.
      if (mesh.parent !== view.scene) view.scene.add(mesh);
      mesh.material = source.material;
      mesh.layers.mask = source.layers.mask;
      return mesh;
    }
    const PA = geometry.attributes?.iPaint?.constructor, SA = geometry.attributes?.iState?.constructor;
    if (!PA || !SA) return null;
    const geo = geometry.clone();
    try {
      const paint = bridge.paint?.toArray?.() || [.81,.55,.055];
      geo.setAttribute("iPaint", new PA(new Float32Array(paint), 3));
      geo.setAttribute("iState", new SA(new Float32Array([0,0,0,1]), 4));
      const exterior = new source.constructor(geo, source.material, 1);
      exterior.count = 1;
      exterior.frustumCulled = false;
      exterior.layers.mask = source.layers.mask;
      exterior.visible = false;
      view.scene.add(exterior);
      mesh = exterior; meshGeo = geo; ownerScene = view.scene;
      ownerModel = source; ownerGeometry = geometry;
      return mesh;
    } catch (e) {
      geo.dispose();
      throw e;
    }
  }
  function installView(view) {
    if (!view || installed.has(view) || typeof view.render !== "function") return;
    installed.add(view);
    const render = view.render;
    let target, scale, matrix;
    view.render = function (...args) {
      const self = this, c = car(), cam = self.camera || bridge.camera, cabin = self.cabin || bridge.cabin;
      renderFormation(self);
      const ext = state.third || (canMove() && state.fly);
      if (mesh) mesh.visible = false;
      if (!c?.pos || !cam || (!ext && state.height === 0)) return render.apply(self,args);
      let cabinWasVisible, cabinHidden = false;
      const applyCamera = () => {
        try {
          if (ext) {
            // Use the freshly settled world position after place(), not a
            // previous frame's camera or a network position.
            if (![c.x,c.z,c.pos.y,c.h].every(Number.isFinite) || !c.quat)
              throw new Error("Waiting for car position");
            const exterior = buildMesh(self);
            if (!exterior) {
              lastError = "Waiting for exterior car model";
              return;
            }
            target ??= c.pos.clone();
            target.set(c.x,c.pos.y+state.height,c.z);
            scale ??= c.pos.clone();
            scale.set(state.length, state.tall, state.width);
            matrix ??= new exterior.matrix.constructor();
            matrix.compose(target,c.quat,scale);
            exterior.setMatrixAt(0,matrix);
            exterior.instanceMatrix.needsUpdate = true;

            cam.position.set(target.x-Math.cos(c.h)*state.distance,
              target.y+state.cameraHeight,target.z-Math.sin(c.h)*state.distance);
            cam.lookAt(target.x,target.y+state.tall,target.z);
            cam.updateMatrixWorld(true);
            exterior.visible = true;

            // Do not hide the interior until the exterior is ready. Restore the
            // game's own visibility setting when the render pass finishes.
            if (cabin && !cabinHidden) {
              cabinWasVisible = cabin.visible;
              cabin.visible = false;
              cabinHidden = true;
            }
          } else {
            cam.position.y += state.height;
            cam.updateMatrixWorld(true);
          }
          lastError = "";
        } catch(e) {
          if(mesh)mesh.visible=false;
          lastError=String(e.message||e);
        }
      };
      // The native render(dt, callbacks, ...) calls callbacks.before() which
      // resets the camera pose. Apply our view AFTER that callback and before
      // the game's world, mirror, depth and cabin passes.
      const callbacks = args[1];
      try {
        if (callbacks && typeof callbacks === "object") {
          args[1] = {
            ...callbacks,
            before(...beforeArgs) {
              callbacks.before?.apply(callbacks,beforeArgs);
              applyCamera();
            }
          };
        } else {
          // Manual/test adapters that do not use the game's callback contract.
          applyCamera();
        }
        return render.apply(self,args);
      } finally {
        if (cabinHidden) cabin.visible = cabinWasVisible;
      }
    };
  }
  function connect(part) {
    if(part.map && part.map!==bridge.map){waypoint=null;pickingWaypoint=false;mapTaxiFeed=null;playerResultSig="";}
    if (part.view && part.view !== bridge.view) { disposeExterior(); disposeFormation(); }
    if (part.people && part.people !== bridge.people) { disposeFormation(); formationActors.length=0; }
    Object.assign(bridge, part);
    installCar(bridge.car); installView(bridge.view); installMap(bridge.map);
    // Keep the friendly extras in step with the freshly connected game objects.
    installRenderCap(bridge.view);
    if (pending && canMove() && car() && bridge.city?.w) {
      const dest = spots().find(s => s[0] === pending.name);
      const xyz = dest ? [dest[1],dest[2],0] : [pending.x,pending.z,pending.h];
      if (pending.city === city() && xyz.every(Number.isFinite)) {
        // Wait until the game has finished loading the new map.
        setTimeout(() => go(...xyz), 2000);
        pending = null;
        try { sessionStorage.removeItem(STORE + ":destination"); } catch {}
      }
    }
    refresh();
  }

  // The uploaded game's modules expose different constructors. Capture their
  // objects at startup, without fetching scripts or accessing network APIs.
  const modules = new Map([[341828,["U","car"]],[337753,["f","view"]],[296139,["f","traffic"]],[60434,["I","map"]],[877478,["S","graphics"]],[532432,["f","people"]]]);
  const patchedFactories = new WeakSet(), patchedQueues = new WeakSet();
  function patchFactory(fn, [exportName, kind]) {
    if (patchedFactories.has(fn)) return fn;
    const wrapped = function (ctx, ...rest) {
      const s = ctx.s;
      ctx.s = function (exports, ...args) {
        if (Array.isArray(exports)) {
          exports = exports.slice();
          for (let i=0; i<exports.length-2; i++) {
            if (exports[i] !== exportName || exports[i+1] !== 0 || typeof exports[i+2] !== "function") continue;
            const Klass = exports[i+2];
            // Module 532432 exposes the neutral pedestrian look and native
            // pool/draw helpers in the same exports array as its constructor.
            let peopleRender;
            if(kind==="people"){
              const get=name=>{
                for(let j=0;j<exports.length-2;j+=3)if(exports[j]===name && exports[j+1]===0)return exports[j+2];
              };
              peopleRender={look:get("D"),pool:get("F"),place:get("J"),commit:get("K")};
            }
            exports[i+2] = new Proxy(Klass, {
              construct(target, argv, newTarget) {
                const obj = Reflect.construct(target, argv, newTarget);
                const part = { [kind]: obj };
                try { part.city = ctx.i(203791); } catch {}
                if (kind === "traffic") {
                  try { part.paint = ctx.i(110528).E; } catch {}
                }
                if(kind==="graphics"){try{part.graphicsOptions=ctx.i(945205);}catch{}}
                if(kind==="people")part.peopleRender=peopleRender;
                connect(part);
                return obj;
              }
            });
            break;
          }
        }
        return s.call(this, exports, ...args);
      };
      try { return fn.call(this, ctx, ...rest); }
      finally { ctx.s = s; }
    };
    patchedFactories.add(wrapped);
    return wrapped;
  }
  function patchChunk(chunk, start = 1) {
    if (!Array.isArray(chunk) || chunk.length < 3) return chunk;
    let group = start;
    for (let i=start; i<chunk.length; i++) {
      if (Array.isArray(chunk[i])) { patchChunk(chunk[i], 0); group = i+1; }
      else if (typeof chunk[i] === "function") {
        const id = chunk.slice(group,i).find(x => modules.has(x));
        if (id !== undefined) chunk[i] = patchFactory(chunk[i], modules.get(id));
        group = i+1;
      }
    }
    return chunk;
  }
  function patchQueue(q) {
    if (!q || typeof q !== "object" || patchedQueues.has(q) || typeof q.push !== "function") return q;
    patchedQueues.add(q);
    if (Array.isArray(q)) q.forEach(c => patchChunk(c));
    const push = q.push;
    q.push = function (...chunks) { return push.apply(this, chunks.map(c => patchChunk(c))); };
    return q;
  }
  try {
    let queue = patchQueue(window.TURBOPACK || []);
    Object.defineProperty(window, "TURBOPACK", {
      configurable: true, enumerable: true,
      get: () => queue, set: value => { queue = patchQueue(value); }
    });
  } catch { /* Manual attach remains available for changed builds. */ }

  window.TaxiLocalTools = {
    state, set, connect, teleport: go, searchStreets, nearbyPlayers, loadPlayerMap, goStreet, goPlayer,
    startWaypoint, goWaypoint, clearWaypoint, chooseGraphics, spawnFormation, clearFormation,
    get formationActive(){return formationActive;},
    // Friendly extras for anyone who wants to call them directly.
    goPlayerAny, lobbyPlayers, loadSoundFile, soundPlay, soundPause, soundStop,
    get soundName() { return soundName; },
    get waypoint() { const p=validWaypoint();return p?{x:p.x,z:p.z,city:p.city}:null; },
    get ready() { return !!(bridge.car && bridge.view); },
    get local() { return local; },
    get coords() { return car() ? { x:car().x, z:car().z, h:car().h } : null; }
  };

  function show() {
    if (!ui) mount();
    if (!ui) return;
    open = !open;
    if(open)pickingWaypoint=false;
    ui.querySelector("#panel").hidden = !open;
    ui.querySelector("#launcher").hidden = open;
    ui.querySelector("#launcher").setAttribute("aria-expanded", String(open));
    stopAltitude();
    clearInterval(refreshTimer);
    refreshTimer = open ? setInterval(refresh,500) : null;
    refresh();
  }
  window.addEventListener("keydown", e => {
    if (e.code === "ShiftRight" && !e.repeat) {
      e.preventDefault(); e.stopImmediatePropagation(); show(); return;
    }
    if (open && e.composedPath().some(x => x === ui?.host)) {
      e.stopPropagation(); return;
    }
  }, true);
  window.addEventListener("blur", stopAltitude);
  window.addEventListener("wheel", e => {
    if (canMove() && state.fly && !open && !bridge.map?.open) {
      e.preventDefault(); e.stopImmediatePropagation();
      set("height", state.height + (e.deltaY < 0 ? state.wheelStep : -state.wheelStep));
    }
  }, {capture:true, passive:false});

  const row = (label, key, step = 1) => `<label class="field"><span>${label}</span><input data-setting="${key}" type="number" step="${step}" min="${bounds[key][0]}" max="${bounds[key][1]}"></label>`;
  const toggle = (label,key,detail) => `<label class="toggle"><div><strong>${label}</strong><small>${detail}</small></div><input data-setting="${key}" type="checkbox" class="switch"></label>`;
  function mount() {
    if (ui || !document.documentElement) return;
    const host = document.createElement("div");
    host.id = "taxi-local-tools-root";
    host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
    hostEl = host;
    ui = host.attachShadow({mode:"open"});
    ui.innerHTML = `<style>
      :host{font-family:Inter,Segoe UI,system-ui,sans-serif;color:#f2f4f8;color-scheme:dark;--border:#2b3038;--accent:#f4c453;-webkit-text-size-adjust:100%}
      *{box-sizing:border-box}
      button,select,input{font:inherit}
      #panel[hidden],#launcher[hidden],#touchFlight[hidden],#waypointToolbar[hidden],#waypointMarker[hidden]{display:none!important}
      #panel{pointer-events:auto;position:absolute;top:max(12px, env(safe-area-inset-top));right:max(12px, env(safe-area-inset-right));width:min(430px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;background:#111419f2;border:1px solid #363b45;border-radius:18px;box-shadow:0 18px 80px #000b;padding:16px 16px calc(14px + env(safe-area-inset-bottom))}
      :host(.lowg) #panel{box-shadow:none;background:#111419}
      :host(.lowg) *,:host(.lowg) *::before,:host(.lowg) *::after{animation:none!important;transition:none!important;text-shadow:none!important;backdrop-filter:none!important}
      :host(.lowg) button:active{transform:none}
      header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:8px}
      h1{font-size:21px;letter-spacing:-.7px;margin:0;line-height:1.1}
      .sub{font-size:11px;color:#939ca9;margin:5px 0 0}
      button{cursor:pointer;background:#272c34;color:#eef0f4;border:1px solid var(--border);border-radius:10px;padding:10px 13px;font-size:14px;font-weight:700;min-height:44px;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
      button:hover{border-color:var(--accent)}
      button:active{transform:scale(.97)}
      button.primary{background:var(--accent);color:#171410;border-color:var(--accent)}
      button.primary:active{background:#ffd76a}
      button:disabled{opacity:.45;cursor:not-allowed;transform:none}
      .close{font-size:22px;line-height:1;padding:4px 10px;min-height:40px;flex:none}
      .status{font-size:11.5px;color:#a8b8b0;padding:9px 11px;background:#1a2222;border-radius:10px;line-height:1.5;margin-bottom:12px}
      nav{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;padding:4px;background:#1b1f26;border-radius:12px;margin-bottom:14px;position:sticky;top:-16px;z-index:2}
      nav button{border:0;background:transparent;color:#9da6b4;min-height:40px;padding:8px 4px;font-size:13px;border-radius:9px}
      nav button.active{background:#363e4b;color:#fff}
      section[hidden]{display:none}
      h2{font-size:11px;color:#aab3c0;letter-spacing:.07em;margin:18px 0 8px;text-transform:uppercase}
      .toggle{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:54px;padding:8px 0;border-bottom:1px solid #242933}
      .toggle strong{font-size:14px;font-weight:650}
      .toggle small{display:block;color:#929ca9;font-size:11.5px;margin-top:3px;line-height:1.35}
      input.switch{appearance:none;-webkit-appearance:none;flex:none;width:44px;height:26px;background:#343b46;border-radius:14px;position:relative;cursor:pointer;margin:0;transition:background .15s}
      input.switch:after{content:"";position:absolute;left:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#cbd2dc;transition:left .15s}
      input.switch:checked{background:var(--accent)}
      input.switch:checked:after{left:21px;background:#171410}
      .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
      .grid.three{grid-template-columns:repeat(3,minmax(0,1fr))}
      .field{display:flex;flex-direction:column;gap:6px;font-size:12px;color:#b9c1cc}
      input[type=number],input[type=text],select{width:100%;border:1px solid var(--border);background:#1c2129;border-radius:10px;padding:11px 10px;color:#f4f6fa;font-size:16px;outline:none;min-height:46px;touch-action:manipulation}
      input[type=range]{width:100%;height:44px;accent-color:var(--accent);background:transparent;border:0;padding:0}
      input:focus,select:focus{border-color:#e3ba57}
      input:disabled,select:disabled{opacity:.45}
      .actions{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
      .actions button{flex:1;min-width:100px}
      .file{display:flex;flex-direction:column;gap:6px;font-size:12px;color:#b9c1cc;margin-bottom:4px}
      input[type=file]{width:100%;border:1px dashed #444c59;background:#1a1f27;border-radius:10px;padding:12px;color:#f4f6fa;font-size:14px;min-height:46px}
      .hint{color:#939ca9;font-size:11.5px;line-height:1.55;margin:9px 0}
      .notice{font-size:12px;color:#f4c453;line-height:1.5;min-height:18px;margin-top:12px}
      .coords{font-size:13px;color:#c2c9d4;font-variant-numeric:tabular-nums;padding:8px 0;white-space:pre-wrap}
      footer{margin-top:14px;padding-top:12px;border-top:1px solid #252b34;display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:11.5px;color:#969faa}
      kbd{background:#252a32;color:#d0d5df;border:1px solid #353d49;padding:3px 7px;border-radius:6px;font:inherit}
      #launcher{display:block;pointer-events:auto;position:absolute;top:max(12px, env(safe-area-inset-top));left:max(12px, env(safe-area-inset-left));z-index:2;background:#171c24;color:#f4c453;border:1px solid #5b4b29;box-shadow:0 6px 24px #0007;border-radius:12px;padding:12px 16px;font-size:14px;font-weight:750;min-height:46px;touch-action:manipulation}
      #touchFlight{pointer-events:auto;position:absolute;right:max(12px, env(safe-area-inset-right));top:38%;display:flex;gap:8px;flex-direction:column;touch-action:none;user-select:none;-webkit-user-select:none}
      #touchFlight .altLabel{font-size:11px;text-align:center;color:#fff;text-shadow:0 1px 3px #000;background:#0a0e16b8;border-radius:8px;padding:4px 6px}
      #touchFlight button{min-width:56px;min-height:56px;padding:4px;font-size:22px;background:#1a202ae8;color:#f4c453;touch-action:none;user-select:none}
      #touchFlight button:active{background:#f4c453;color:#171410}
      #waypointToolbar{pointer-events:auto;position:absolute;top:max(10px, env(safe-area-inset-top));left:50%;transform:translateX(-50%);background:#111419f2;border:1px solid #363b45;border-radius:14px;padding:10px 12px;max-width:calc(100vw - 24px);width:max-content;box-shadow:0 6px 24px #0005;text-align:center;z-index:3}
      #waypointPrompt{font-size:13px;color:#f4c453;font-weight:650;margin-bottom:8px}
      #waypointToolbar .actions{margin:0;gap:6px}
      #waypointToolbar button{min-height:44px;font-size:13px}
      #waypointMarker{position:fixed;pointer-events:none;width:26px;height:26px;transform:translate(-50%,-50%);border:3px solid #fff;background:#19a8e7;border-radius:50%;box-shadow:0 1px 5px #000b;z-index:2}
      #waypointMarker:after{content:"";position:absolute;inset:5px;border-radius:50%;background:#fff}
      .players{display:flex;flex-direction:column;gap:8px}
      .player{display:flex;align-items:center;justify-content:space-between;gap:10px;background:#1a1f27;border:1px solid #2b3038;border-radius:12px;padding:9px 11px;min-height:56px}
      .player .pname{font-size:14px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .player button{flex:none;min-height:42px;padding:8px 16px;font-size:13px}
      @media (max-width:520px){
        #panel{left:max(8px, env(safe-area-inset-left));right:max(8px, env(safe-area-inset-right));top:max(8px, env(safe-area-inset-top));width:auto;max-height:calc(100dvh - 16px);border-radius:20px;padding:14px 14px calc(14px + env(safe-area-inset-bottom))}
        .grid.three{grid-template-columns:repeat(2,minmax(0,1fr))}
        nav{top:-14px}
      }
      @media (prefers-reduced-motion:reduce){
        #panel,#launcher,#touchFlight button{transition:none!important}
      }
    </style>
    <button id="launcher" aria-label="Open taxi tools" aria-expanded="false">Taxi tools</button>
    <div id="touchFlight" hidden aria-label="Flight altitude controls">
      <button data-alt="1" aria-label="Increase altitude">↑</button>
      <span class="altLabel" id="altLabel" aria-live="polite">0 m</span>
      <button data-alt="-1" aria-label="Decrease altitude">↓</button>
    </div>
    <div id="waypointMarker" hidden aria-hidden="true"></div>
    <div id="waypointToolbar" hidden>
      <div id="waypointPrompt" aria-live="polite"></div>
      <div class="actions"><button id="mapPickAgain">Move pin</button><button id="mapGoWaypoint" class="primary">Teleport</button><button id="mapCancelWaypoint">Cancel</button></div>
    </div>
    <div id="panel" hidden>
      <header><div><h1>Taxi Tools</h1><div class="sub">Camera, performance &amp; test tools</div></div><button class="close" id="close" aria-label="Close">×</button></header>
      <div class="status" id="status">Waiting for adapter…</div>
      <nav>
        <button data-tab="camera" class="active">Camera</button>
        <button data-tab="travel">Travel</button>
        <button data-tab="npc">NPCs</button>
        <button data-tab="radio">Audio</button>
        <button data-tab="test">Settings</button>
      </nav>
      <section id="camera">
        ${toggle("Third-person","third","Exterior view and visual car model")}
        <h2>Camera &amp; size</h2><div class="grid">${row("Altitude (m)","height",.5)}${row("Distance (m)","distance",.5)}${row("Camera height (m)","cameraHeight",.5)}${row("Length ×","length",.1)}${row("Height ×","tall",.1)}${row("Width ×","width",.1)}</div>
        <h2>Flight</h2>${toggle("Fly mode","fly","Use normal driving controls · wheel or ↑/↓ changes altitude")}
        <div class="grid">${row("Flight speed","flySpeed")}${row("Altitude step (m)","wheelStep",.5)}</div>
        ${toggle("Altitude indicator","showHeight","Show your local height beside flight buttons (not sent to other players)")}
        ${toggle("Flight boost","burn","35% more speed during private test flight")}
        <h2>Performance</h2>
        ${toggle("Lightweight menu","lowGraphics","Reduce menu effects and animations")}
        ${toggle("Reduced render resolution","renderCapEnabled","Cap the game's internal rendering scale")}
        <label class="field">Resolution cap <span id="renderScaleLabel">50%</span><input data-setting="renderScale" type="range" min=".4" max="1" step=".05"></label>
        <div class="coords" id="renderInfo">Waiting for renderer…</div>
        <div class="actions"><button id="nativeLow">Lowest game preset</button><button id="nativeAuto">Automatic</button></div>
        <p class="hint">The native graphics buttons may reload the game. Lower resolution reduces image quality.</p>
      </section>
      <section id="travel" hidden>
        <h2>Collision mode</h2><select data-setting="collision"><option value="normal">Normal</option><option value="cars">Ignore cars</option><option value="all">No clip — keep ground</option></select>
        <h2>Position</h2><div class="coords" id="coords">Waiting for taxi…</div>
        <div class="grid three"><label class="field">X<input id="x" type="number" step="any" inputmode="decimal"></label><label class="field">Z<input id="z" type="number" step="any" inputmode="decimal"></label><label class="field">Heading<input id="h" type="number" step="any" inputmode="decimal" value="0"></label></div>
        <div class="actions"><button id="copy">Use current</button><button id="teleport" class="primary">Teleport</button></div>
        <h2>Map waypoint</h2>
        <div class="coords" id="waypointStatus">No waypoint selected</div>
        <div class="actions"><button id="pickWaypoint">Select on map</button><button id="goWaypoint" class="primary">Teleport</button><button id="clearWaypoint">Clear</button></div>
        <h2>Street search (Οδοί)</h2>
        <label class="field">Street name<input id="streetQuery" type="text" placeholder="e.g. Τσιμισκή" autocomplete="off"></label>
        <div class="actions"><button id="findStreet">Find streets</button></div>
        <select id="streetResults" aria-label="Matching streets"><option value="">Search loaded streets</option></select>
        <div class="actions"><button id="goStreet">Teleport to street</button></div>
        <h2>Map taxi search</h2>
        <label class="field">Taxi number<input id="playerQuery" type="text" inputmode="numeric" placeholder="All visible taxis" autocomplete="off"></label>
        <div class="actions"><button id="findPlayer">Find taxis</button></div>
        <select id="playerResults" aria-label="Matching taxis"><option value="">Search visible taxis</option></select>
        <div class="actions"><button id="goPlayer">Teleport near taxi</button></div>
        <div class="coords" id="playerMapStatus">Waiting for live taxi markers…</div>
        <p class="hint">Automatically uses the live taxi collection and the native map visibility filter. No need to open the map.</p>
        <h2>Test taxis</h2>
        <div class="players" id="lobbyList"><p class="hint">No taxis visible yet.</p></div>
        <p class="hint">Shows up to 50 results; search by taxi number to find distant map taxis.</p>
        <h2>Landmarks</h2><select id="spawns"><option value="">Waiting for map…</option></select>
        <div class="actions"><button id="spawn">Go to landmark</button></div>
        <h2>Maps</h2><select id="maps"></select><div class="actions"><button id="mapGo">Open map</button><button id="mapTeleport">Map + teleport</button></div>
        <p class="hint">Map changes navigate normally. Travel tools require an authorized private session.</p>
      </section>
      <section id="npc" hidden>
        <h2>NPC formations</h2>
        <label class="field">Shape<select data-setting="npcShape">
          <option value="circle">Circle</option><option value="square">Square</option><option value="dome">3D dome</option>
        </select></label>
        <div class="grid">${row("NPC count (4–24)","npcCount")}${row("Radius (m)","npcRadius",.5)}</div>
        ${toggle("Follow taxi","npcFollow","Move the formation with your car, or keep it at the spawn point")}
        <div class="actions"><button id="spawnFormation" class="primary">Spawn / recenter</button><button id="clearFormation">Clear</button></div>
        <div class="coords" id="formationStatus" aria-live="polite">Waiting for pedestrian renderer…</div>
        <p class="hint">Decorative NPCs only. They are visible on your screen, do not interact, and are not sent to multiplayer.</p>
      </section>
      <section id="radio" hidden>
        <h2>Soundboard</h2>
        <p class="hint">Pick a sound file for local playback on your device.</p>
        <label class="file">Sound file<input id="soundFile" type="file" accept="audio/*"></label>
        <div class="actions"><button id="soundPlay" class="primary">▶ Play</button><button id="soundPause">⏸ Pause</button><button id="soundRepeat" aria-pressed="false">🔁 Repeat</button></div>
        <div class="grid"><label class="field">Volume<input id="soundVolume" data-setting="soundVolume" type="range" min="0" max="1" step="0.05"></label></div>
        <div class="coords" id="soundStatus">No sound loaded</div>
        <div class="actions"><button id="soundStop">■ Stop</button></div>
        <p class="hint">Audio plays on your device only; it is not broadcast or connected to game radio or voice.</p>
      </section>
      <section id="test" hidden>
        <h2>Session settings</h2>
        ${toggle("Private-session testing","privateTesting","Enable movement tools only when testing an authorized private session")}
        <p class="hint">Normal server accounts, subscriptions and queues are not modified.</p>
        <div class="actions"><button id="reset">Reset menu settings</button></div>
      </section>
      <div class="notice" id="notice"></div><footer><span>Settings save automatically</span><kbd>Right Shift</kbd></footer>
    </div>`;
    document.documentElement.appendChild(host);
    const q = s => ui.querySelector(s);
    q("#close").onclick = show;
    q("#launcher").onclick = show;
    q("#spawnFormation").onclick=spawnFormation;
    q("#clearFormation").onclick=clearFormation;
    q("#nativeLow").onclick=()=>chooseGraphics(false);
    q("#nativeAuto").onclick=()=>chooseGraphics(true);
    q("#pickWaypoint").onclick=startWaypoint;
    q("#mapPickAgain").onclick=startWaypoint;
    q("#goWaypoint").onclick=q("#mapGoWaypoint").onclick=goWaypoint;
    q("#clearWaypoint").onclick=clearWaypoint;
    q("#mapCancelWaypoint").onclick=()=>{
      if(pickingWaypoint){pickingWaypoint=false;refresh();}
      else clearWaypoint();
    };
    ui.querySelectorAll("[data-alt]").forEach(b=>{
      const change=()=>{
        if(canMove()&&state.fly&&!open&&!bridge.map?.open) set("height",state.height+Number(b.dataset.alt)*state.wheelStep);
        else stopAltitude();
      };
      b.addEventListener("pointerdown",e=>{
        if(!canMove()||!state.fly||open||bridge.map?.open)return;
        stopAltitude(); change();
        b.setPointerCapture?.(e.pointerId);
        altitudeTimer=setInterval(change,180);
        e.preventDefault(); e.stopPropagation();
      });
      for(const type of ["pointerup","pointercancel","lostpointercapture"]) b.addEventListener(type,stopAltitude);
      b.onclick=e=>{if(e.detail===0)change();e.stopPropagation();};
    });
    ui.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => {
      ui.querySelectorAll("[data-tab]").forEach(a => a.classList.toggle("active",a===b));
      activeTab=b.dataset.tab;
      ui.querySelectorAll("section").forEach(s => s.hidden=s.id!==activeTab);
      refresh();
    });
    ui.querySelectorAll("[data-setting]").forEach(i => {
      i.onchange = () => set(i.dataset.setting, i.type==="checkbox"?i.checked:i.value);
      if(i.dataset.setting==="soundVolume")i.oninput=i.onchange;
    });
    q("#copy").onclick = () => {
      if (!car()) return message("Waiting for the adapter.");
      for (const k of ["x","z","h"]) q("#"+k).value = car()[k];
    };
    q("#teleport").onclick = () => {
      const vals = ["x","z","h"].map(k=>q("#"+k).value.trim());
      if (vals.some(v=>!v)) return message("Enter X, Z and heading.");
      go(...vals.map(Number));
    };
    let searchedStreet = "";
    q("#findStreet").onclick = () => {
      searchedStreet=q("#streetQuery").value.trim();
      const results=searchStreets(searchedStreet), select=q("#streetResults");
      select.replaceChildren(new Option(results.length?"Select street":"No matching loaded streets",""));
      for(const s of results) select.append(new Option(s.label+" · "+Math.round(s.dist)+" m",s.id));
      if(results.length)select.selectedIndex=1;
      message(!searchedStreet?"Enter a street name.":results.length?results.length+" matching loaded streets.":"No matching loaded streets. Try another name or drive nearer.");
    };
    q("#goStreet").onclick = () => {
      const id=q("#streetResults").value;
      if(!id)return message("Search and select a street.");
      goStreet(searchedStreet,id);
    };
    q("#findPlayer").onclick=loadPlayerMap;
    q("#playerQuery").addEventListener("input",()=>renderPlayerSearch(false));
    q("#goPlayer").onclick = () => {
      const id=q("#playerResults").value;
      if(!id)return message("Search and select a taxi.");
      goPlayer(id);
    };
    // Lobby list: one tap to drive over to a player.
    q("#lobbyList").addEventListener("click", e => {
      const btn = e.target?.closest?.("button[data-player]");
      if (!btn) return;
      goPlayerAny(btn.dataset.player);
    });
    // Soundboard: upload, play, pause, repeat.
    q("#soundFile").addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (file) loadSoundFile(file);
    });
    q("#soundPlay").onclick = soundPlay;
    q("#soundPause").onclick = soundPause;
    q("#soundStop").onclick = soundStop;
    q("#soundRepeat").onclick = () => {
      set("soundRepeat", !state.soundRepeat);
      updateSoundUI();
    };
    q("#spawn").onclick = () => {
      const value = q("#spawns").value, s=spots()[Number(value)];
      if (value !== "" && s) go(s[1],s[2],car()?.h||0);
      else message("Select a landmark.");
    };
    for (const [id,label,route] of cities) q("#maps").append(new Option(label,id));
    q("#maps").value=city();
    q("#mapGo").onclick = () => {
      const item=cities.find(c=>c[0]===q("#maps").value);
      if (item) location.assign(item[2]);
    };
    q("#mapTeleport").onclick = () => {
      if (!canMove()) return message("Enable private-session testing first.");
      const item=cities.find(c=>c[0]===q("#maps").value);
      const raw=["x","z","h"].map(k=>q("#"+k).value.trim());
      const [x,z,h]=raw.map(Number);
      if(!item||raw.some(v=>!v)||![x,z,h].every(Number.isFinite)) return message("Enter destination X, Z and heading.");
      if(item[0]===city()) return go(x,z,h);
      try { sessionStorage.setItem(STORE+":destination",JSON.stringify({city:item[0],x,z,h})); }
      catch { return message("Could not save destination."); }
      location.assign(item[2]);
    };
    q("#reset").onclick = () => {
      clearFormation(); mapTaxiFeed=null;playerResultSig="";Object.assign(state,defaults); stopAltitude(); soundStop(); waypoint=null;pickingWaypoint=false; save(); syncAll(); refresh(); message("Settings reset.");
    };

    syncAll();
    refresh();
  }
  let lastSpawns, lastCity;
  const setText = (el, value) => { if(el && el.textContent !== value) el.textContent = value; };
  function refresh() {
    if (!ui) return;
    const q=s=>ui.querySelector(s);
    q("#touchFlight").hidden=!(canMove()&&state.fly&&!open&&!bridge.map?.open);
    q("#launcher").hidden=open||!!(canMove()&&bridge.map?.open&&(pickingWaypoint||validWaypoint()));
    if(bridge.map?.open)stopAltitude();
    updateWaypointUI();
    q("#altLabel").hidden=!state.showHeight;
    setText(q("#altLabel"),Math.round(state.height)+" m");
    if (!open) return;
    for(const id of ["#teleport","#spawn","#mapTeleport","#goStreet","#goPlayer","#findPlayer"]) q(id).disabled=!canMove();
    setText(q("#playerMapStatus"),!canMove()?"Enable private-session testing first.":mapTaxiSource()?"Live taxi markers available · map filter respected":"Waiting for live taxi markers…");
    const point=validWaypoint();
    q("#pickWaypoint").disabled=!canMove()||!bridge.map?.known;
    q("#goWaypoint").disabled=!canMove()||!point;
    q("#clearWaypoint").disabled=!point;
    setText(q("#waypointStatus"),point?"X "+Math.round(point.x)+"   Z "+Math.round(point.z):"No waypoint selected");
    ui.querySelectorAll("[data-setting]").forEach(i=>{
      const k=i.dataset.setting;
      if(["fly","flySpeed","wheelStep","collision","burn"].includes(k))i.disabled=!canMove();
      if(k==="renderScale")i.disabled=!state.renderCapEnabled;
      if(ui.activeElement===i) return;
      const v=state[i.dataset.setting];
      if(i.type==="checkbox"){if(i.checked!==!!v)i.checked=!!v;}
      else if(i.type==="range"){if(Number(i.value)!==Number(v))i.value=String(v);}
      else if(i.value!==String(v))i.value=v;
    });
    setText(q("#status"),(local?"LOCAL TEST":state.privateTesting?"PRIVATE TEST · manually enabled":"PUBLIC · visual/audio controls only")+" · "+(bridge.car&&bridge.view?"Connected":"Waiting for game objects")+(lastError?" · "+lastError:""));
    if(car()) setText(q("#coords"),`X ${car().x.toFixed(1)}   Z ${car().z.toFixed(1)}   H ${car().h.toFixed(2)}`);
    const source=bridge.city?.w?.spawns, map=city();
    if(source!==lastSpawns || map!==lastCity){
      lastSpawns=source; lastCity=map;
      const list=spots(), current=q("#spawns").value;
      q("#spawns").replaceChildren(new Option(list.length?"Select landmark":"No landmarks exposed",""));
      list.forEach((s,i)=>q("#spawns").append(new Option(s[0],i)));
      q("#spawns").value=current;
    }
    setText(q("#renderScaleLabel"),Math.round(state.renderScale*100)+"%");
    const scale=paceControl?.pace?.scale;
    setText(q("#renderInfo"),Number.isFinite(scale)?"Current internal scale: "+Math.round(scale*100)+"%":"Waiting for renderer…");
    const hasGraphics=typeof bridge.graphics?.choose==="function"&&!!bridge.graphicsOptions?.CHOICES?.length;
    q("#nativeLow").disabled=q("#nativeAuto").disabled=!hasGraphics;
    q("#spawnFormation").disabled=!formationReady();
    q("#clearFormation").disabled=!formationActive;
    setText(q("#formationStatus"),formationError||(formationActive?state.npcCount+" local NPCs · "+(state.npcFollow?"following taxi":"anchored"):(formationReady()?"Ready · local only":"Waiting for pedestrian renderer…")));
    if(activeTab==="travel"){renderPlayerSearch(false);renderLobby();}
    if(activeTab==="radio")updateSoundUI();
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",mount,{once:true}); else mount();
})();
