//Populate our filesystem from Module['files']
var FTEH = {h: [],	//[sharequake] var: the engine is an ES module (strict mode), one scope per instance
		f: {}};
var FTE_SW=null;

if (!Module['canvas'])
{	//we need a canvas to throw our webgl crap at...
	Module['canvas'] = document.getElementById('canvas');
	if (!Module['canvas'])
	{
		console.log("No canvas element defined yet.");
		Module.canvas = document.createElement("canvas");
		Module.canvas.style.width="100%";
		Module.canvas.style.height="100%";
		document.body.appendChild(Module['canvas']);
	}
}

Module['loadcachedfiles'] = function()
{	//recover any previously saved files they might have drag+dropped.
	addRunDependency("loadcachedfiles");
	try
	{
		caches.open('user').then((c)=>{Module['cache']=c;return c.keys();}).then((keys)=>{
			const cache = Module['cache'];
			for(var r of keys)
			{
				const idx = r.url.indexOf("/_/")
				if (idx < 0)
					continue;	//wtf? that entry should not have been in this cache object.
				const fn = r.url.substr(idx+3);
				addRunDependency(fn);
				const response = cache.match(r).then((response)=>{return response.arrayBuffer();}).then((buffer)=>{
					let b = FTEH.h[_emscriptenfte_buf_createfromarraybuf(buffer)];
					b.n = fn;
					FTEH.f[b.n] = b;
				}).finally(()=>{removeRunDependency(fn);});
			}
		}).finally(()=>{removeRunDependency("loadcachedfiles");});
	}
	catch(e)
	{
		removeRunDependency("loadcachedfiles");
	}
};

Module['preRun'] = Module['loadcachedfiles'];
if (typeof Module['files'] !== "undefined" && Object.keys(Module['files']).length>0)
{
	Module['preRun'] = function()
	{
		Module['loadcachedfiles']();

		Module['curfile'] = undefined;

		let files = Module['files'];
		let names = Object.keys(files);
		for (let i = 0; i < names.length; i++)
		{
			let ab = files[names[i]];
			let n = names[i];
			if (typeof ab == "string")
			{	//if its a string, assume it to be a url of some kind for us to resolve.
				addRunDependency(n);

				let xhr = new XMLHttpRequest();
				xhr.responseType = "arraybuffer";
				xhr.open("GET", ab);
				xhr.onload = function ()
				{
					if (Module['curfile'] == n)
						Module['curfile'] = undefined;
					if (this.status >= 200 && this.status < 300)
					{
						let b = FTEH.h[_emscriptenfte_buf_createfromarraybuf(this.response)];
						b.n = n;
						FTEH.f[b.n] = b;
						removeRunDependency(n);
					}
					else
						removeRunDependency(n);
				};
				xhr.onprogress = function(e)
				{
					if (typeof Module['curfile'] == "undefined")
						Module['curfile'] = n;	//take it.
					if (Module['setStatus'] && Module['curfile']==n)
				        Module['setStatus'](n + ' (' + e.loaded + '/' + e.total + ')');
				};
				xhr.onerror = function ()
				{
					if (Module['curfile'] == n)
						Module['curfile'] = undefined;
					removeRunDependency(n);
				};
				xhr.send();
			}
			else if (typeof ab.then == "function")
			{	//a 'thenable' thing... assume it'll resolve into an arraybuffer.
				addRunDependency(n);
				ab.then(
					value =>
					{	//success
						let b = FTEH.h[_emscriptenfte_buf_createfromarraybuf(value)];
						b.n = n;
						FTEH.f[b.n] = b;
						removeRunDependency(n);
					},
					reason =>
					{	//failure
						console.log(reason);
						removeRunDependency(n);
					}
					);
			}
			else
			{	//otherwise assume array buffer.
				let b = FTEH.h[_emscriptenfte_buf_createfromarraybuf(ab)];
				b.n = n;
				FTEH.f[b.n] = b;
			}
		}
	}
}
else if (!Module['manifest'])
{
	let man = window.location.protocol + "//" + window.location.host + window.location.pathname;
	if (man.substr(-1) != '/')
		man += ".fmf";
	else
		man += "index.fmf";
	Module['manifest'] = man;
	
	if (window.location.hash != "")
		Module['manifest'] = window.location.hash.substring(1);
}

if (!Module['arguments'])	//the html can be explicit about its args if it sets this to an empty array or w/e
{
	Module['arguments'] = [];

	// use query string in URL as command line
	const qstrings = decodeURIComponent(window.location.search.substring(1));
	if (qstrings != "")
	{
		const qstring = qstrings.split(" ");
		for (let i = 0; i < qstring.length; i++)
		{
			if (qstring[i] == '-manifest')
				man = undefined; //don't do double manifest args...
			if ((qstring[i] == '+sv_port_rtc' || qstring[i] == '+connect' || qstring[i] == '+join' || qstring[i] == '+observe' || qstring[i] == '+qtvplay') && i+1 < qstring.length)
			{
				Module['arguments'] = Module['arguments'].concat(qstring[i+0], qstring[i+1]);
				i++;
			}
			else if (!document.referrer)	//ignore args from referers in order to try to protect against dodgy srgs a little.
				Module['arguments'] = Module['arguments'].concat(qstring[i]);
		}
	}

	if (Module['manifest'] != undefined)
		Module['arguments'] = Module['arguments'].concat(['-manifest', Module['manifest']]);

	//registerProtocolHandler needs to be able to pass it through to us... so only allow it if we're parsing args from the url.
	Module['mayregisterscemes'] = true;
}

// [sharequake] the shell's way in: run console commands (FTEC.cbufadd queues them for the next frame)
Module['command'] = function(text) { FTEC.cbufadd(text + '\n'); };
// [sharequake] read back a file the engine wrote (tools/build_nav.py: generated nav meshes)
Module['readFile'] = function(name) { var f = FTEH.f[name]; return f ? f.d.slice(0, f.l) : null; };
Module['fileNames'] = function() { return Object.keys(FTEH.f); };
// [sharequake] add a file while the game runs (a map fetched when a level change asked for it)
Module['addFile'] = function(name, ab) { var b = FTEH.h[_emscriptenfte_buf_createfromarraybuf(ab)]; b.n = name; FTEH.f[name] = b; };
Module['hasFile'] = function(name) { return !!FTEH.f[name]; };
// [sharequake] take one out again (the shell's Shareware music turned off): its name goes, open readers keep it
Module['removeFile'] = function(name) { var f = FTEH.f[name]; if (!f) return false; delete FTEH.f[name]; f.n = null; _emscriptenfte_buf_release(f.h); return true; };
// [sharequake] stop this engine for good: its frame loop, its listeners and its audio, so the next
// game can start a fresh instance on a fresh canvas (src/engine/engine.js)
Module['stop'] = function() {
	FTEC.aborted = true;
	var all = ['mousedown', 'mouseup', 'mousemove', 'wheel', 'mousewheel', 'mouseout', 'keypress', 'keydown', 'keyup',
		'touchstart', 'touchend', 'touchcancel', 'touchleave', 'touchmove', 'dragenter', 'dragover', 'drop', 'message', 'resize',
		'pointerlockerror', 'pointerlockchange', 'mozpointerlockchange', 'webkitpointerlockchange', 'focus', 'blur',
		'visibilitychange', 'gamepadconnected', 'gamepaddisconnected', 'beforeunload'];
	all.forEach(function(e) {
		if (Module['canvas']) Module['canvas'].removeEventListener(e, FTEC.handleevent, {capture: true});
		document.removeEventListener(e, FTEC.handleevent, true);
		window.removeEventListener(e, FTEC.handleevent, true);
	});
	// (OpenAL's contexts: a Map in today's Emscripten, an object before; each has a timer that feeds it)
	try {
		if (typeof AL !== 'undefined' && AL.contexts) {
			var ctxs = typeof AL.contexts.values === 'function' ? Array.from(AL.contexts.values()) : Object.keys(AL.contexts).map(function(k) { return AL.contexts[k]; });
			ctxs.forEach(function(x) {
				if (!x) return;
				if (x.interval) { clearInterval(x.interval); x.interval = 0; }
				if (x.audioCtx && x.audioCtx.state !== 'closed') x.audioCtx.close();
			});
			AL.paused = true;	// (and nothing starts them again)
		}
	} catch (e) {}
	try { if (FTEC.decodectx) FTEC.decodectx.close(); } catch (e) {}
	try { if (FTEC.wakelock) FTEC.wakelock.release(); } catch (e) {}
	try { if (FTEC.bgworker) { FTEC.bgworker.terminate(); FTEC.bgworker = null; } } catch (e) {}
	try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) {}
	// (and nothing on the page keeps this instance, its memory above all, reachable: on a 32-bit browser
	// the next instance's memory may not fit beside it)
	if (FTEC.bgvis) { document.removeEventListener('visibilitychange', FTEC.bgvis); FTEC.bgvis = null; }
	window.onresize = null;
	window.onhashchange = null;
};
