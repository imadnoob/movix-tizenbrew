// Small server on the TV itself, started by TizenBrew. Relays videos with the Referer and Origin their hosts expect,
// which a web page may not set. Written for Node 4, found on 2018 TVs. Reachable from the TV only.
'use strict';
(function () {
    var http = require('http'), https = require('https'), url = require('url');
    var PORT = 8788, APP = 'https://movix.fun';

    function cors(extra) {
        var h = { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': '*', 'Access-Control-Allow-Private-Network': 'true' };
        Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
        return h;
    }
    function fail(res, code) {
        if (res.headersSent) return res.end();
        res.writeHead(code, cors());
        res.end();
    }
    /** Public addresses only: a page must not use this to reach the home network. */
    function allowed(u) {
        return /^https?:$/.test(u.protocol || '') && u.hostname && u.hostname.indexOf('.') > 0 &&
            !/^(127|10|0|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\.|\.local$/.test(u.hostname);
    }
    function rewrite(text, base, referer) {
        function link(u) { return '/s?r=' + encodeURIComponent(referer) + '&u=' + encodeURIComponent(url.resolve(base, u)); }
        return text.split(/\r?\n/).map(function (line) {
            if (!line.trim()) return line;
            if (line[0] !== '#') return link(line.trim());
            return line.replace(/URI="([^"]+)"/g, function (all, u) { return /^(data|skd):/.test(u) ? all : 'URI="' + link(u) + '"'; });
        }).join('\n');
    }
    function relay(req, res, target, referer, hops) {
        var u = url.parse(target);
        if (!allowed(u) || hops > 5) return fail(res, 403);
        var headers = { 'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0', 'Accept': '*/*', 'Accept-Encoding': 'identity', 'Referer': referer, 'Origin': referer.replace(/\/$/, '') };
        if (req.headers.range) headers.Range = req.headers.range;
        var up = (u.protocol === 'https:' ? https : http).get({ hostname: u.hostname, port: u.port, path: u.path, headers: headers }, function (r) {
            if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
                r.resume();
                return relay(req, res, url.resolve(target, r.headers.location), referer, hops + 1);
            }
            var type = r.headers['content-type'] || 'application/octet-stream';
            if (r.statusCode === 200 && (/mpegurl/i.test(type) || /\.(m3u8|txt)$/i.test(u.pathname))) {
                var parts = [];
                r.on('data', function (d) { parts.push(d); });
                r.on('end', function () {
                    var text = Buffer.concat(parts).toString('utf8'), list = /^\s*#EXTM3U/.test(text);
                    res.writeHead(200, cors({ 'Content-Type': list ? 'application/vnd.apple.mpegurl' : type, 'Cache-Control': 'no-store' }));
                    res.end(list ? rewrite(text, target, referer) : text);
                });
                return;
            }
            var out = { 'Content-Type': type };
            ['content-length', 'content-range', 'accept-ranges'].forEach(function (h) { if (r.headers[h]) out[h] = r.headers[h]; });
            res.writeHead(r.statusCode, cors(out));
            r.pipe(res);
        });
        up.on('error', function () { fail(res, 502); });
        up.setTimeout(20000, function () { up.abort(); });
        res.on('close', function () { up.abort(); });
    }

    http.createServer(function (req, res) {
        var u = url.parse(req.url, true);
        if (req.method === 'OPTIONS') { res.writeHead(204, cors()); return res.end(); }
        if (req.headers.origin !== APP) return fail(res, 403); // other sites opened on the TV
        if (u.pathname === '/ping') { res.writeHead(200, cors({ 'Content-Type': 'application/json' })); return res.end('{"app":"movix"}'); }
        if (u.pathname === '/s' && u.query.u && /^https?:\/\/[^\/\s]+\/$/.test(u.query.r || '')) return relay(req, res, u.query.u, u.query.r, 0);
        fail(res, 404);
    }).on('error', function () {}).listen(PORT, '127.0.0.1');
})();
