// ==UserScript==
// @name         Taxi Local Tools (Mobile & Desktop)
// @namespace    local.taxi.devtools
// @version      1.4.0
// @description  Mobile and desktop camera tools with opt-in private-session movement testing.
// @match        https://www.tarifas.cab/*
// @match        https://tarifas.cab/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://localhost/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  "use strict";
  if (window.TaxiLocalTools) return;
  const local = ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
  const STORE = "taxi-local-tools:v1";
  const defaults = {
    third: false, height: 0, distance: 12, cameraHeight: 5,
    length: 1, tall: 1, width: 1, collision: "normal",
    fly: false, flySpeed: 30, wheelStep: 5, privateTesting: false, balance: 0, mockPremium: false
  };
  const finite = (v, fallback, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  function load() {
    try { return { ...defaults, ...JSON.parse(localStorage.getItem(STORE) || "{}") }; }
    catch { return { ...defaults }; }
  }
  const state = load();
  const bounds = {
    height: [-300, 2000], distance: [3, 300], cameraHeight: [1, 200],
    length: [.1, 10], tall: [.1, 10], width: [.1, 10],
    flySpeed: [1, 300], wheelStep: [.1, 100], balance: [0, 1e15]
  };
  for (const [k, [lo, hi]] of Object.entries(bounds)) state[k] = finite(state[k], defaults[k], lo, hi);
  if (!["normal", "cars", "all"].includes(state.collision)) state.collision = "normal";
  state.privateTesting = state.privateTesting === true;
  const canMove = () => local || state.privateTesting;
  if (!canMove()) { state.fly = false; state.collision = "normal"; }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch {} }
  const bridge = {};
  let refreshTimer = null;
  let altitudeTimer = null;
  const stopAltitude = () => { clearInterval(altitudeTimer); altitudeTimer = null; };
  const installed = new WeakSet();
  let ui, open = false, mesh, meshGeo, ownerView, lastError = "";
  let waypoint = null, pickingWaypoint = false;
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
  function set(k, value) {
    if (!local && ["balance","mockPremium"].includes(k)) return;
    if (!canMove() && ["fly","collision"].includes(k)) return;
    if(k==="privateTesting") value=value===true;
    if (bounds[k]) value = finite(value, defaults[k], ...bounds[k]);
    if (k === "collision" && !["normal","cars","all"].includes(value)) return;
    if (!Object.hasOwn(defaults, k)) return;
    if (state[k] === value) return;
    state[k] = value;
    if(!canMove()){ state.fly=false; state.collision="normal"; waypoint=null; pickingWaypoint=false; }
    if(!state.fly) stopAltitude();
    save(); refresh();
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
    const pin=map.pin, toggleMap=map.toggle, over=map.over;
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
  function nearbyPlayers(term = "") {
    const c = car(), others = bridge.traffic?.others;
    if (!c || !Array.isArray(others)) return [];
    const query = String(term).trim().replace(/^#/, "");
    const results=[];
    for (const p of others) {
      if (!p || p.gone || p.licence==null || ![p.x,p.z,p.h].every(Number.isFinite)) continue;
      const id=String(p.licence);
      if (!/^\d+$/.test(id) || !id.includes(query)) continue;
      const dist=Math.hypot(p.x-c.x,p.z-c.z);
      if (dist<650) results.push({id,dist,x:p.x,z:p.z,h:p.h});
    }
    return results.sort((a,b)=>Number(b.id===query)-Number(a.id===query)||a.dist-b.dist).slice(0,50);
  }
  function goPlayer(id) {
    if (!canMove()) return message("Enable private-session testing first.");
    const p = nearbyPlayers(String(id)).find(p=>p.id===String(id));
    if (!p) return message("Taxi is no longer nearby. Search again.");
    return go(p.x-10*Math.cos(p.h),p.z-10*Math.sin(p.h),p.h);
  }
  function installCar(c) {
    if (!c || installed.has(c)) return;
    installed.add(c);
    // Physics changes stay disabled until local or explicitly opted in.
    const update = c.update, box = c.box, collide = c.collide, stay = c.stay;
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
      if (!canMove() || !state.fly) return update.apply(this, args);
      const dt = finite(args[0], .016, 0, .1);
      // The game combines its own touchscreen, keyboard and wheel into this input.
      const input = args[1];
      const gas = open ? 0 : finite(input?.gas,0,0,1);
      const brake = open ? 0 : finite(input?.brake,0,0,1);
      const steer = open ? 0 : finite(input?.steer,0,-1,1);
      this.h += steer * dt * 1.8;
      const d = (gas-brake) * dt * state.flySpeed;
      this.x += Math.cos(this.h) * d;
      this.z += Math.sin(this.h) * d;
      this.v = this.side = this.yaw = 0;
      if (Array.isArray(this.hits)) this.hits.length = 0;
      this.settle?.(dt);
    };
  }
  function buildMesh(view) {
    if (mesh && ownerView === view) return mesh;
    const model = bridge.model || bridge.traffic?.pools?.[0]?.list?.[0];
    if (!model?.geo || !model.mesh || !view.scene) return null;
    if (mesh) { ownerView?.scene?.remove(mesh); meshGeo?.dispose(); }
    const geo = model.geo.clone();
    const paint = bridge.paint?.toArray?.() || [.81,.55,.055];
    const PA = geo.attributes?.iPaint?.constructor, SA = geo.attributes?.iState?.constructor;
    if (!PA || !SA) return null;
    geo.setAttribute("iPaint", new PA(new Float32Array(paint), 3));
    geo.setAttribute("iState", new SA(new Float32Array([0,0,0,1]), 4));
    mesh = new model.mesh.constructor(geo, model.mesh.material, 1);
    mesh.frustumCulled = false;
    mesh.layers.mask = model.mesh.layers.mask;
    mesh.visible = false;
    view.scene.add(mesh);
    meshGeo = geo; ownerView = view;
    return mesh;
  }
  function installView(view) {
    if (!view || installed.has(view) || typeof view.render !== "function") return;
    installed.add(view);
    const render = view.render;
    let target, scale, matrix;
    view.render = function (...args) {
      const c = car(), cam = this.camera || bridge.camera, cabin = this.cabin || bridge.cabin;
      if (c?.pos && cam) {
        try {
          const ext = state.third || (canMove() && state.fly);
          const exterior = ext ? buildMesh(this) : mesh;
          if (exterior) exterior.visible = ext;
          if (cabin) cabin.visible = !ext;
          if (ext) {
            target ??= c.pos.clone();
            target.set(c.pos.x,c.pos.y+state.height,c.pos.z);
            if (exterior) {
              scale ??= c.pos.clone();
              scale.set(state.length, state.tall, state.width);
              matrix ??= new exterior.matrix.constructor();
              matrix.compose(target, c.quat, scale);
              exterior.setMatrixAt(0, matrix);
              exterior.instanceMatrix.needsUpdate = true;
            }
            cam.position.set(target.x - Math.cos(c.h)*state.distance,
              target.y + state.cameraHeight, target.z - Math.sin(c.h)*state.distance);
            cam.lookAt(target.x, target.y + state.tall, target.z);
            cam.updateMatrixWorld(true);
          } else if (state.height !== 0) {
            cam.position.y += state.height;
            cam.updateMatrixWorld(true);
          }
          lastError = "";
        } catch (e) { lastError = String(e.message || e); }
      }
      return render.apply(this, args);
    };
  }
  function connect(part) {
    if(part.map && part.map!==bridge.map){waypoint=null;pickingWaypoint=false;}
    Object.assign(bridge, part);
    installCar(bridge.car); installView(bridge.view); installMap(bridge.map);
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
  const modules = new Map([[341828,["U","car"]],[337753,["f","view"]],[296139,["f","traffic"]],[60434,["I","map"]]]);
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
            exports[i+2] = new Proxy(Klass, {
              construct(target, argv, newTarget) {
                const obj = Reflect.construct(target, argv, newTarget);
                const part = { [kind]: obj };
                try { part.city = ctx.i(203791); } catch {}
                if (kind === "traffic") {
                  try { part.paint = ctx.i(110528).E; } catch {}
                }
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
    state, set, connect, teleport: go, searchStreets, nearbyPlayers, goStreet, goPlayer,
    startWaypoint, goWaypoint, clearWaypoint,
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
    ui = host.attachShadow({mode:"open"});
    ui.innerHTML = `<style>
      :host{font-family:Inter,Segoe UI,system-ui,sans-serif;color:#f2f4f8;color-scheme:dark;--border:#2b3038;--accent:#f4c453}
      *{box-sizing:border-box} #panel[hidden]{display:none}
      #panel{pointer-events:auto;position:absolute;top:24px;right:24px;width:min(410px,calc(100vw - 32px));max-height:calc(100vh - 48px);overflow:auto;background:#111419;border:1px solid #363b45;border-radius:16px;box-shadow:0 18px 80px #000b;padding:18px}
      header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px} h1{font-size:20px;letter-spacing:-.7px;margin:0} .sub{font-size:11px;color:#939ca9;margin:6px 0 16px}
      button,select,input{font:inherit} button{cursor:pointer;background:#272c34;color:#eef0f4;border:1px solid var(--border);border-radius:8px;padding:8px 11px;font-size:12px;font-weight:650} button:hover{border-color:var(--accent)}
      button.primary{background:var(--accent);color:#171410;border-color:var(--accent)} .close{font-size:18px;line-height:20px;padding:3px 8px} .status{font-size:11px;color:#a8b8b0;padding:7px 8px;background:#1a2222;border-radius:7px;line-height:1.5;margin-bottom:12px}
      nav{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;padding:4px;background:#1b1f26;border-radius:10px;margin-bottom:14px} nav button{border:0;background:transparent;color:#9da6b4} nav button.active{background:#363e4b;color:#fff}
      section[hidden]{display:none} h2{font-size:11px;color:#aab3c0;letter-spacing:.07em;margin:15px 0 8px;text-transform:uppercase}
      .toggle{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid #242933}.toggle strong{font-size:13px;font-weight:600}.toggle small{display:block;color:#929ca9;font-size:11px;margin-top:3px}
      input.switch{appearance:none;flex:none;width:36px;height:20px;background:#343b46;border-radius:12px;position:relative;cursor:pointer;margin:0} input.switch:after{content:"";position:absolute;left:3px;top:3px;width:14px;height:14px;border-radius:50%;background:#cbd2dc} input.switch:checked{background:var(--accent)} input.switch:checked:after{left:19px;background:#171410}
      .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.grid.three{grid-template-columns:repeat(3,minmax(0,1fr))}
      .field{display:flex;flex-direction:column;gap:5px;font-size:11px;color:#b9c1cc}input[type=number],input[type=text],select{width:100%;border:1px solid var(--border);background:#1c2129;border-radius:7px;padding:8px;color:#f4f6fa;font-size:13px;outline:none}
      input:focus,select:focus{border-color:#e3ba57} input:disabled,select:disabled,button:disabled{opacity:.42;cursor:not-allowed}.actions{display:flex;gap:8px;margin-top:12px}.actions button{flex:1}
      .hint{color:#939ca9;font-size:11px;line-height:1.55;margin:9px 0}.notice{font-size:11px;color:#f4c453;line-height:1.5;min-height:18px;margin-top:12px}.coords{font-size:12px;color:#c2c9d4;font-variant-numeric:tabular-nums;padding:7px 0;white-space:pre-wrap}
      footer{margin-top:12px;padding-top:12px;border-top:1px solid #252b34;display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#969faa} kbd{background:#252a32;color:#d0d5df;border:1px solid #353d49;padding:3px 6px;border-radius:5px;font:inherit}
      #launcher{display:none}
      #launcher[hidden],#touchFlight[hidden],#waypointToolbar[hidden],#waypointMarker[hidden]{display:none!important}
      #waypointToolbar{pointer-events:auto;position:absolute;top:10px;left:50%;transform:translateX(-50%);background:#111419f2;border:1px solid #363b45;border-radius:12px;padding:8px 10px;max-width:calc(100vw - 24px);width:max-content;box-shadow:0 6px 24px #0005;text-align:center;z-index:3}
      #waypointPrompt{font-size:12px;color:#f4c453;font-weight:650;margin-bottom:6px}
      #waypointToolbar .actions{margin:0;gap:5px}
      #waypointMarker{position:fixed;pointer-events:none;width:24px;height:24px;transform:translate(-50%,-50%);border:3px solid #fff;background:#19a8e7;border-radius:50%;box-shadow:0 1px 5px #000b;z-index:2}
      #waypointMarker:after{content:"";position:absolute;inset:5px;border-radius:50%;background:#fff}
      #launcher{pointer-events:auto;position:absolute;top:12px;left:12px;z-index:2;background:#171c24;color:#f4c453;border:1px solid #5b4b29;box-shadow:0 6px 24px #0007;border-radius:12px;padding:12px 14px;font-size:13px;font-weight:750;touch-action:manipulation}
      #touchFlight{pointer-events:auto;position:absolute;right:12px;top:40%;display:flex;gap:6px;flex-direction:column;touch-action:none;user-select:none}
      #touchFlight .altLabel{font-size:10px;text-align:center;color:#fff;text-shadow:0 1px 3px #000}
      #touchFlight button{min-width:44px;min-height:44px;padding:4px;background:#1a202ae8;color:#f4c453;touch-action:none;user-select:none;font-size:17px}
      #touchFlight button:active{background:#f4c453;color:#171410}
      @media (pointer:coarse),(hover:none){#launcher{display:block}}
      @media(max-width:500px){#panel{right:12px;top:12px;max-height:calc(100vh - 24px)}}
    </style>
    <button id="launcher" aria-label="Open taxi tools" aria-expanded="false">Taxi tools</button>
    <div id="touchFlight" hidden aria-label="Flight altitude controls">
      <button data-alt="1" aria-label="Increase altitude">↑</button>
      <span class="altLabel" id="altLabel">0 m</span>
      <button data-alt="-1" aria-label="Decrease altitude">↓</button>
    </div>
    <div id="waypointMarker" hidden aria-hidden="true"></div>
    <div id="waypointToolbar" hidden>
      <div id="waypointPrompt" aria-live="polite"></div>
      <div class="actions"><button id="mapPickAgain">Move pin</button><button id="mapGoWaypoint" class="primary">Teleport</button><button id="mapCancelWaypoint">Cancel</button></div>
    </div>
    <div id="panel" hidden>
      <header><h1>Taxi local tools</h1><button class="close" id="close" aria-label="Close">×</button></header>
      <div class="sub">Camera &amp; private test controls</div><div class="status" id="status">Waiting for adapter…</div>
      ${toggle("Private-session testing","privateTesting","Enable movement tools only when testing your authorized private session")}
      <nav><button data-tab="camera" class="active">Camera</button><button data-tab="travel">Travel</button><button data-tab="test">Test</button></nav>
      <section id="camera">
        ${toggle("Third-person","third","Exterior view and visual car model")}
        <h2>Camera &amp; size</h2><div class="grid">${row("Altitude (m)","height",.5)}${row("Distance (m)","distance",.5)}${row("Camera height (m)","cameraHeight",.5)}${row("Length ×","length",.1)}${row("Height ×","tall",.1)}${row("Width ×","width",.1)}</div>
        <h2>Test flight</h2>${toggle("Fly mode","fly","Use normal driving controls · wheel or ↑/↓ changes altitude")}
        <div class="grid">${row("Flight speed","flySpeed")}${row("Altitude step (m)","wheelStep",.5)}</div>
      </section>
      <section id="travel" hidden>
        <h2>Collision mode</h2><select data-setting="collision"><option value="normal">Normal</option><option value="cars">Ignore cars</option><option value="all">No clip — keep ground</option></select>
        <h2>Position</h2><div class="coords" id="coords">Waiting for taxi…</div>
        <div class="grid three"><label class="field">X<input id="x" type="number" step="any"></label><label class="field">Z<input id="z" type="number" step="any"></label><label class="field">Heading<input id="h" type="number" step="any" value="0"></label></div>
        <div class="actions"><button id="copy">Use current</button><button id="teleport" class="primary">Teleport</button></div>
        <h2>Map waypoint</h2>
        <div class="coords" id="waypointStatus">No waypoint selected</div>
        <div class="actions"><button id="pickWaypoint">Select on map</button><button id="goWaypoint" class="primary">Teleport</button><button id="clearWaypoint">Clear</button></div>
        <h2>Street search (Οδοί)</h2>
        <label class="field">Street name<input id="streetQuery" type="text" placeholder="e.g. Τσιμισκή" autocomplete="off"></label>
        <div class="actions"><button id="findStreet">Find streets</button></div>
        <select id="streetResults" aria-label="Matching streets"><option value="">Search loaded streets</option></select>
        <div class="actions"><button id="goStreet">Teleport to street</button></div>
        <h2>Nearby taxis</h2>
        <label class="field">Taxi number<input id="playerQuery" type="text" inputmode="numeric" placeholder="All nearby taxis" autocomplete="off"></label>
        <div class="actions"><button id="findPlayer">Find nearby taxis</button></div>
        <select id="playerResults" aria-label="Nearby matching taxis"><option value="">Search nearby taxis</option></select>
        <div class="actions"><button id="goPlayer">Teleport near taxi</button></div>
        <p class="hint">Only streets and taxis loaded by the current game are searched.</p>
        <h2>Landmarks</h2><select id="spawns"><option value="">Waiting for map…</option></select>
        <div class="actions"><button id="spawn">Go to landmark</button></div>
        <h2>Maps</h2><select id="maps"></select><div class="actions"><button id="mapGo">Open map</button><button id="mapTeleport">Map + teleport</button></div>
        <p class="hint">Map changes navigate normally. Movement tools require local or opted-in private-session testing.</p>
      </section>
      <section id="test" hidden>
        <h2>Standalone test values</h2><div class="grid">${row("Mock balance","balance")}</div>
        ${toggle("Mock premium","mockPremium","Preview UI state only; no entitlement or feature access")}
        <p class="hint">These values are separate from the game's saves, account balance and subscriptions.</p>
        <div class="coords" id="preview"></div>
        <div class="actions"><button id="reset">Reset menu settings</button></div>
      </section>
      <div class="notice" id="notice"></div><footer><span>Settings save automatically</span><kbd>Right Shift</kbd></footer>
    </div>`;
    document.documentElement.appendChild(host);
    const q = s => ui.querySelector(s);
    q("#close").onclick = show;
    q("#launcher").onclick = show;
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
      ui.querySelectorAll("section").forEach(s => s.hidden=s.id!==b.dataset.tab);
    });
    ui.querySelectorAll("[data-setting]").forEach(i => {
      i.onchange = () => set(i.dataset.setting, i.type==="checkbox"?i.checked:i.value);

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
    q("#findPlayer").onclick = () => {
      const results=nearbyPlayers(q("#playerQuery").value), select=q("#playerResults");
      select.replaceChildren(new Option(results.length?"Select taxi":"No nearby matching taxis",""));
      for(const p of results) select.append(new Option("Taxi #"+p.id+" · "+Math.round(p.dist)+" m",p.id));
      if(results.length)select.selectedIndex=1;
      message(results.length?results.length+" matching nearby taxis.":"No matching taxis nearby.");
    };
    q("#goPlayer").onclick = () => {
      const id=q("#playerResults").value;
      if(!id)return message("Search and select a nearby taxi.");
      goPlayer(id);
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
      Object.assign(state,defaults); stopAltitude(); waypoint=null;pickingWaypoint=false; save(); refresh(); message("Settings reset.");
    };

    refresh();
  }
  let lastSpawns, lastCity;
  const setText = (el, value) => { if(el.textContent !== value) el.textContent = value; };
  function refresh() {
    if (!ui) return;
    const q=s=>ui.querySelector(s);
    q("#touchFlight").hidden=!(canMove()&&state.fly&&!open&&!bridge.map?.open);
    q("#launcher").hidden=open||!!(canMove()&&bridge.map?.open&&(pickingWaypoint||validWaypoint()));
    if(bridge.map?.open)stopAltitude();
    updateWaypointUI();
    setText(q("#altLabel"),Math.round(state.height)+" m");
    if (!open) return;
    for(const id of ["#teleport","#spawn","#mapTeleport","#goStreet","#goPlayer"]) q(id).disabled=!canMove();
    const point=validWaypoint();
    q("#pickWaypoint").disabled=!canMove()||!bridge.map?.known;
    q("#goWaypoint").disabled=!canMove()||!point;
    q("#clearWaypoint").disabled=!point;
    setText(q("#waypointStatus"),point?"X "+Math.round(point.x)+"   Z "+Math.round(point.z):"No waypoint selected");
    ui.querySelectorAll("[data-setting]").forEach(i=>{
      const k=i.dataset.setting;
      if(["fly","flySpeed","wheelStep","collision"].includes(k))i.disabled=!canMove();
      if(["balance","mockPremium"].includes(k))i.disabled=!local;
      if(ui.activeElement===i) return;
      const v=state[i.dataset.setting]; if(i.type==="checkbox"){if(i.checked!==!!v)i.checked=!!v;} else if(i.value!==String(v))i.value=v;
    });
    setText(q("#status"),(local?"LOCAL TEST":state.privateTesting?"PRIVATE TEST · manually enabled":"PUBLIC · visual controls only")+" · "+(bridge.car&&bridge.view?"Connected":"Waiting for game objects")+(lastError?" · "+lastError:""));
    if(car()) setText(q("#coords"),`X ${car().x.toFixed(1)}   Z ${car().z.toFixed(1)}   H ${car().h.toFixed(2)}`);
    const source=bridge.city?.w?.spawns, map=city();
    if(source!==lastSpawns || map!==lastCity){
      lastSpawns=source; lastCity=map;
      const list=spots(), current=q("#spawns").value;
      q("#spawns").replaceChildren(new Option(list.length?"Select landmark":"No landmarks exposed",""));
      list.forEach((s,i)=>q("#spawns").append(new Option(s[0],i)));
      q("#spawns").value=current;
    }
    setText(q("#preview"),local?`Test balance: ${Number(state.balance).toLocaleString()} · Mock premium: ${state.mockPremium?"on":"off"}`:"Test values are available only on localhost.");
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",mount,{once:true}); else mount();
})();

