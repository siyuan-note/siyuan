// 动画只在页面加载时选取一次。进度变化和上次退出等待结束都沿用同一次选择。
window.bootLogo = (() => {
    const svg = document.querySelector("#bg svg");
    const drawings = {cross, peaks, ink, pixels, whirl};
    const variants = ["original", "left", "inward", "right", ...Object.keys(drawings)];
    const bootVariant = variants[Math.floor(Math.random() * variants.length)];
    const render = drawings[bootVariant];
    const duration = !render && bootVariant !== "original" ? 2500 : 2000;
    svg.dataset.bootVariant = bootVariant;

    const clamp = a => Math.max(0, Math.min(1, a));
    const portion = (a, b, v) => clamp((v - a) / (b - a));
    const smooth = x => x * x * (3 - 2 * x);
    const step = (a, b, v) => smooth(portion(a, b, v));
    const out = x => 1 - (1 - x) ** 3;
    const mix = (a, b, p) => a + (b - a) * p;
    const lerp = (a, b, p) => [mix(a[0], b[0], p), mix(a[1], b[1], p)];
    const {sin, cos, PI, sqrt} = Math;
    const tau = 2 * PI;
    const hash = n => {
        const s = sin(91.84 * n + 56.27) * 6846.345;
        return s - Math.floor(s);
    };
    const top = [[37.052, 371.676], [306.909, 101.818], [512, 306.909], [717.091, 101.818], [986.948, 371.676]];
    const H = 550.507;
    const low = top.map(([x, y]) => [x, y + H]);
    const faces = [0, 1, 2, 3].map(i => [top[i], top[i + 1], low[i + 1], low[i]]);
    const red = "#d23f31";
    const gray = "#3b3e43";
    const color = i => i % 2 === 0 ? red : gray;
    const hot = i => i % 2 === 0 ? "#ff7661" : "#adb6c4";

    // 原有四种动画共用沿折页斜边分布的光带。
    function setupStreaks() {
        const ns = "http://www.w3.org/2000/svg";
        const streaks = svg.querySelector(".streaks");
        const edges = faces.flatMap(([a, b, c, d], i) => [
            {x1: a[0], y1: a[1], x2: b[0], y2: b[1], color: color(i)},
            {x1: d[0], y1: d[1], x2: c[0], y2: c[1], color: color(i)},
        ]);
        const perEdge = 16; // 每条斜边上的光带数
        edges.forEach((e) => {
            for (let i = 0; i < perEdge; i++) {
                // 沿斜边均匀采样终点（带轻微抖动，避免过于规整）
                const t = (i + 0.5) / perEdge + (Math.random() - 0.5) * 0.08;
                const ex = e.x1 + (e.x2 - e.x1) * t;
                const ey = e.y1 + (e.y2 - e.y1) * t;
                // 光带沿斜边方向延伸（长度为该斜边方向上的一小段）
                const len = 60 + Math.random() * 80;
                const ux = (e.x2 - e.x1);
                const uy = (e.y2 - e.y1);
                const ul = Math.sqrt(ux * ux + uy * uy);
                // 起点沿斜边反方向延伸 len
                const sx = ex - ux / ul * len;
                const sy = ey - uy / ul * len;
                const line = document.createElementNS(ns, "line");
                line.setAttribute("x1", sx);
                line.setAttribute("y1", sy);
                line.setAttribute("x2", ex);
                line.setAttribute("y2", ey);
                line.setAttribute("stroke", e.color);
                line.setAttribute("stroke-width", 3 + Math.random() * 3);
                line.setAttribute("stroke-linecap", "round");
                line.setAttribute("class", "streak");
                line.style.filter = "drop-shadow(0 0 4px rgba(210,63,49,.5))";
                // 光带初始从该斜边的法向外侧远处出发，汇聚时平移回斜边
                const angle = Math.random() * tau;
                const dist = 600 + Math.random() * 800;
                line.style.setProperty("--dx", Math.cos(angle) * dist + "px");
                line.style.setProperty("--dy", Math.sin(angle) * dist + "px");
                line.style.setProperty("--delay", (Math.random() * 0.4) + "s");
                streaks.appendChild(line);
            }
        });
        if (bootVariant === "original") {
            return;
        }
        const lines = Array.from(streaks.querySelectorAll(".streak"));
        const paths = Array.from(svg.querySelectorAll(".logo path"));
        const defs = document.createElementNS(ns, "defs");
        const gradient = document.createElementNS(ns, "radialGradient");
        gradient.id = "boot-fragment-gradient";
        [["0%", "1"], ["65%", "1"], ["100%", "0"]].forEach(([offset, opacity]) => {
            const stop = document.createElementNS(ns, "stop");
            stop.setAttribute("offset", offset);
            stop.setAttribute("stop-color", "white");
            stop.setAttribute("stop-opacity", opacity);
            gradient.appendChild(stop);
        });
        defs.appendChild(gradient);
        const redClip = document.createElementNS(ns, "clipPath");
        const grayClip = document.createElementNS(ns, "clipPath");
        redClip.id = "boot-logo-red";
        grayClip.id = "boot-logo-gray";
        paths.forEach((path, index) => (index % 2 ? grayClip : redClip).appendChild(path.cloneNode()));
        defs.append(redClip, grayClip);
        const mask = document.createElementNS(ns, "mask");
        mask.id = "boot-fragment-mask";
        mask.setAttribute("maskUnits", "userSpaceOnUse");
        mask.setAttribute("x", "0");
        mask.setAttribute("y", "0");
        mask.setAttribute("width", "1024");
        mask.setAttribute("height", "1024");
        const base = document.createElementNS(ns, "rect");
        base.setAttribute("width", "1024");
        base.setAttribute("height", "1024");
        base.setAttribute("fill", "white");
        base.setAttribute("class", "boot-reveal-base");
        mask.appendChild(base);
        const redGroup = document.createElementNS(ns, "g");
        const grayGroup = document.createElementNS(ns, "g");
        redGroup.style.filter = "drop-shadow(0 0 4px rgba(210,63,49,.5))";
        grayGroup.style.filter = "drop-shadow(0 0 4px rgba(130,135,143,.35))";
        streaks.append(redGroup, grayGroup);
        lines.forEach((line, index) => {
            const edgeIndex = Math.floor(index / perEdge);
            const i = index % perEdge;
            const {x1, y1, x2, y2} = edges[edgeIndex];
            const t = (Math.floor(i / 4) + .5) / 4;
            const x = x1 + (x2 - x1) * t;
            const y = y1 + (y2 - y1) * t + (edgeIndex % 2 ? -1 : 1) * 550 * ((i % 4 + .5) / 8);
            const position = bootVariant === "inward" ? Math.min(x, 1024 - x) / 512 : bootVariant === "right" ? (1024 - x) / 1024 : x / 1024;
            const angle = bootVariant === "inward" ? (x < 512 ? 1 : -1) : bootVariant === "right" ? -1 : 1;
            const delay = 1.65 + position * .45;
            line.setAttribute("x1", String(x));
            line.setAttribute("x2", String(x));
            line.setAttribute("y1", String(y - 52));
            line.setAttribute("y2", String(y));
            line.style.filter = "";
            line.style.setProperty("--delay", (Math.random() * .3) + "s");
            line.style.setProperty("--fall-delay", delay + "s");
            line.style.setProperty("--fall-mid", angle * 70 + "deg");
            line.style.setProperty("--fall-end", angle * 90 + "deg");
            (Math.floor(edgeIndex / 2) % 2 === 0 ? redGroup : grayGroup).appendChild(line);
            const spot = document.createElementNS(ns, "circle");
            spot.setAttribute("cx", String(x));
            spot.setAttribute("cy", String(y));
            spot.setAttribute("r", "95");
            spot.setAttribute("fill", "url(#boot-fragment-gradient)");
            spot.setAttribute("class", "boot-reveal");
            spot.style.setProperty("--reveal-delay", (delay + .1) + "s");
            mask.appendChild(spot);
        });
        defs.appendChild(mask);
        svg.prepend(defs);
        paths.forEach(path => path.setAttribute("mask", "url(#boot-fragment-mask)"));
        svg.appendChild(streaks);
    }

    let ctx;
    const draw = (points, closed = true) => {
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) {
            ctx.lineTo(points[i][0], points[i][1]);
        }
        if (closed) {
            ctx.closePath();
        }
    };
    const fill = (points, ink, strength = 1) => {
        if (strength <= 0) {
            return;
        }
        ctx.save();
        ctx.globalAlpha *= clamp(strength);
        draw(points);
        ctx.fillStyle = ink;
        ctx.fill();
        ctx.restore();
    };
    const dot = ([x, y], r, ink, strength = 1, aspect = 1) => {
        if (r <= 0 || strength <= 0) {
            return;
        }
        ctx.save();
        ctx.globalAlpha *= clamp(strength);
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * aspect, 0, 0, tau);
        ctx.fillStyle = ink;
        ctx.fill();
        ctx.restore();
    };
    const clip = points => {
        draw(points);
        ctx.clip();
    };

    // 滴墨满页：用每片折页裁剪墨水，水面与飞溅的墨滴分开绘制。
    function ink(t) {
        const order = [2, 1, 0, 3];
        faces.forEach((sheet, i) => {
            const delay = order[i] * 0.093;
            const dt = t - delay;
            if (dt < 0) {
                return;
            }
            const hit = lerp(sheet[3], sheet[2], 0.5);
            const x = hit[0];
            const y = hit[1];
            const fall = clamp(dt / 0.46);
            const body = color(i);
            if (fall < 1) {
                const r = 40 * out(portion(0, 0.15, dt));
                const cy = mix(-172 - 110 * hash(i + 8), y, fall ** 2);
                const stretch = 1 + 1.9 * fall ** 2;
                const radius = r / sqrt(stretch);
                const h = r * sqrt(stretch);
                ctx.beginPath();
                ctx.moveTo(x, cy - 2.35 * h);
                ctx.bezierCurveTo(x + 0.23 * radius, cy - h, x + radius, cy - 0.67 * h, x + radius, cy);
                ctx.ellipse(x, cy, radius, h, 0, 0, PI);
                ctx.bezierCurveTo(x - radius, cy - 0.67 * h, x - 0.23 * radius, cy - h, x, cy - 2.35 * h);
                ctx.fillStyle = body;
                ctx.fill();
                return;
            }
            const s = dt - 0.46;
            const splash = clamp(s / 0.50);
            const level = step(0, 1.19, s);
            const coast = step(0.71, 1.22, s);
            const wave = (px, layer) => {
                const d = px - x;
                const crest = 44 * sin(d / 64 + 8.3 * s + 2.3 * i + layer * 1.85) + 14 * cos(d / 29 - s * 11 + layer * 2);
                return y + 10 - (H + 164) * level - 92 * sin(splash * PI) + (crest - 24 * layer) * (1 - coast) * step(0, 0.17, s);
            };
            if (splash < 1) {
                const w = 193 * out(splash);
                ctx.save();
                ctx.beginPath();
                ctx.ellipse(x, y, w, 0.27 * w, 0, 0, tau);
                ctx.strokeStyle = body;
                ctx.lineWidth = 9 * (1 - splash) ** 2;
                ctx.stroke();
                ctx.restore();
            }
            ctx.save();
            clip(sheet);
            if (s < 0.24) {
                ctx.beginPath();
                ctx.arc(x, y, 42 + 228 * out(s / 0.24), 0, tau);
                ctx.clip();
            }
            // 取两层波浪的上沿，整片墨水始终使用折页原色。
            const points = [];
            for (let px = x - 154; px <= x + 154; px += 5.5) {
                points.push([px, Math.min(wave(px, 0), wave(px, 1))]);
            }
            fill([...points, [x + 155, 1000], [x - 155, 1000]], body);
            ctx.restore();
            for (let j = 0; j < 4; j++) {
                const q = clamp(s / (0.29 + 0.17 * hash(j + i)));
                const dx = (j % 2 ? 1 : -1) * (62 + 94 * hash(6 * i + j));
                const dy = 156 + 162 * hash(7 * i + j);
                dot([x + q * dx, y - dy * 4 * q * (1 - q)], (9 + 8 * hash(i + 9 * j)) * (1 - q * q), body, 1, 1.18);
            }
        });
    }

    // 像素归位：只为本次选中的动画生成网格，整段动画共用同一批随机参数。
    const blocks = [];
    if (bootVariant === "pixels") {
        faces.forEach((sheet, i) => {
            const cols = i === 0 || i === 3 ? 5 : 4;
            for (let k = 0; k < cols; k++) {
                const a = lerp(sheet[0], sheet[1], k / cols);
                const b = lerp(sheet[0], sheet[1], (k + 1) / cols);
                for (let row = 0; row < 10; row++) {
                    const x = (a[0] + b[0]) * 0.5;
                    const y = (a[1] + b[1]) * 0.5 + (row + 0.5) * H / 10;
                    const index = blocks.length;
                    const delay = 0.54 * x / 1024 + 0.7 * (1 - y / 1024) + 0.22 * hash(index);
                    blocks.push({x, y, dx: b[0] - a[0], i, delay: Math.max(0, delay * 1.1 - 0.31), spin: hash(index + 29), jitter: hash(index + 19)});
                }
            }
        });
    }
    function pixels(t) {
        const seal = step(1.49, 1.94, t);
        for (const {x, y, dx, i, delay, spin, jitter} of blocks) {
            const p = portion(delay, delay + 0.69, t);
            if (p === 0) {
                continue;
            }
            const u = 1 - out(p);
            const size = 0.22 + 0.78 * step(0.1, 0.94, p);
            const flip = Math.abs(cos(PI * step(0.04, 0.87, p)));
            const skew = (i % 2 ? 1 : -1) * step(0.47, 0.95, p);
            const w = (dx - 4.8 + seal * 5.6) * size / 2;
            const h = (H / 10 - 5 + seal * 5.8) * size * (0.13 + 0.87 * flip) / 2;
            ctx.save();
            ctx.translate(x + (spin - 0.55) * 450 * u, y + (jitter * 380 + 145) * u);
            ctx.rotate((spin - 0.5) * PI * u);
            ctx.transform(1, skew, 0, 1, 0, 0);
            ctx.globalAlpha *= step(0, 0.29, p);
            ctx.fillStyle = color(i);
            ctx.fillRect(-w, -h, 2 * w, 2 * h);
            ctx.globalAlpha *= 1 - step(0.51, 1, p);
            ctx.fillStyle = hot(i);
            ctx.fillRect(-w, -h, 2 * w, 2 * h);
            ctx.restore();
        }
        if (seal > 0) {
            faces.forEach((face, i) => fill(face, color(i), seal));
        }
    }

    // 每片折页分给 32 束光。位置和运动参数只生成一次，避免光带在相邻帧之间跳动。
    const lanes = 32;
    const beams = [];
    if ([cross, peaks, whirl].includes(render)) {
        for (let i = 0; i < faces.length; i++) {
            for (let j = 0; j < lanes; j++) {
                const seed = 5 * (i * lanes + j);
                beams.push({i, v: (j + 0.5) / lanes, a: hash(seed + 1), b: hash(seed + 2), c: hash(seed + 3), d: hash(seed + 4)});
            }
        }
    }
    const ease = (a, b, t) => {
        const x = portion(a, b, t);
        return x * x * x * (10 + x * (6 * x - 15));
    };
    const point = (i, u, v) => [mix(top[i][0], top[i + 1][0], u), mix(top[i][1], top[i + 1][1], u) + H * v];

    function drawBeams(t, fadeAt, settleAt, project) {
        if (t >= settleAt) {
            faces.forEach((face, i) => fill(face, color(i)));
            return;
        }
        const traces = [];
        const strips = [];
        for (const beam of beams) {
            const {path, width, depth, energy, strip, stripDepth = depth} = project(beam);
            const ink = color(beam.i);
            if (width > 0.02 && energy > 0.001) {
                traces.push({path, width, depth, energy, ink});
            }
            if (strip) {
                strips.push({strip, depth: stripDepth, ink});
            }
        }
        // 用原色叠画两层淡光和一条实线，按远近遮挡。落定后由各自的色块铺满折页。
        traces.sort((a, b) => a.depth - b.depth);
        const bloom = 1 - step(fadeAt - 0.38, fadeAt, t);
        ctx.save();
        for (const [scale, opacity] of [[4.7, 0.065 * bloom], [2.15, 0.16 * bloom], [1, 1]]) {
            if (!opacity) {
                continue;
            }
            for (const {path, width, energy, ink} of traces) {
                draw(path, false);
                ctx.lineWidth = width * scale;
                ctx.strokeStyle = ink;
                ctx.globalAlpha = opacity * energy;
                ctx.stroke();
            }
        }
        ctx.restore();
        strips.sort((a, b) => a.depth - b.depth);
        for (const {strip, ink} of strips) {
            fill(strip, ink);
        }
    }

    // 折光交错：两组斜向光带交叉穿入，沿折页的斜边伸展。
    function cross(t) {
        drawBeams(t, 1.61, 1.89, ({i, v, a, b, c, d}) => {
            const sign = i % 2 ? 1 : -1;
            const side = i < 2 ? -1 : 1;
            const order = Math.abs(2 * v - 1);
            const p = portion(0.24 * c + 0.08 * (i % 2), 0.93 + 0.28 * a + 0.09 * order, t);
            const away = (1 - p) ** 2 * (1 + 0.86 * p);
            const u = 0.17 + 0.66 * d;
            const [targetX, targetY] = point(i, u, v);
            const angle = sign * PI / 4;
            const dist = (770 + 540 * b) * away * side * (a > 0.79 ? -1 : 1);
            const offset = (c - 0.5) * 840 * away;
            const x = targetX + cos(angle) * dist - sin(angle) * offset;
            const y = targetY + sin(angle) * dist + cos(angle) * offset;
            const timing = 1.01 + 0.24 * order + 0.055 * (i % 2) + 0.065 * b;
            const extend = ease(timing - 0.15, timing + 0.34, t);
            const half = 18 + 30 * a + 54 * sin(PI * p);
            const left = mix(x - half, top[i][0], extend);
            const right = mix(x + half, top[i + 1][0], extend);
            const leftY = y + sign * (left - x);
            const rightY = y + sign * (right - x);
            const width = 5.2 + 3.5 * b;
            const paint = ease(timing + 0.03, timing + 0.48, t);
            let strip;
            if (paint > 0) {
                const dy = mix(width * sqrt(2), H / lanes + 5, paint) / 2;
                strip = [[left, leftY - dy], [right, rightY - dy], [right, rightY + dy], [left, leftY + dy]];
            }
            return {path: [[left, leftY], [right, rightY]], width: width * (1 - paint), depth: b,
                energy: step(0, 0.28, p), strip, stripDepth: v};
        });
    }

    // 双脊光瀑：按最终俯角从 SVG 反推折页的高度和纵深，让两条折脊在旋转时朝外凸起。
    const view = Math.asin(1 / sqrt(3));
    const panelHeight = H / cos(view);
    const profile = top.map(([x, y]) => [x - 512, (512 - y - H / 2) / sin(view)]);
    function peaks(t) {
        const turn = ease(0.2, 1.66, t);
        const swivel = -0.86 * (1 - turn) + 0.27 * sin(PI * turn);
        const tilt = -view + 0.58 * (1 - turn) - 0.46 * sin(PI * turn);
        const bank = -0.3 * (1 - turn);
        const size = 0.81 + 0.19 * turn + 0.075 * sin(PI * turn);
        const perspective = 0.00025 * (1 - turn);
        const project = (i, u, v) => {
            const x = mix(profile[i][0], profile[i + 1][0], u);
            const z = mix(profile[i][1], profile[i + 1][1], u);
            const y = (v - 0.5) * panelHeight;
            const a = x * cos(swivel) - z * sin(swivel);
            const b = z * cos(swivel) + x * sin(swivel);
            const h = y * cos(tilt) + b * sin(tilt);
            const depth = b * cos(tilt) - y * sin(tilt);
            const k = size / (1 - depth * perspective);
            return [512 + k * (a * cos(bank) - h * sin(bank)), 512 + k * (h * cos(bank) + a * sin(bank)), depth];
        };
        drawBeams(t, 1.54, 1.9, ({i, v: u, a, b, c, d}) => {
            const ridge = i % 2 ? u : 1 - u;
            const wait = 0.25 * a + 0.19 * ridge;
            const p = portion(wait - 0.08, 0.78 + wait + 0.17 * d, t);
            const sign = i % 2 ? 1 : -1;
            const away = (1 - p) ** 2 * (1 + 0.85 * p);
            const extend = ease(0.72 + wait, 1.39 + wait * 0.57, t);
            const center = mix(0.08 + 0.84 * b, 0.5, extend) + sign * (1.56 + 0.42 * a) * away;
            const head = u + (c - 0.5) * 1.32 * away;
            const half = mix(0.05 + 0.084 * c + 0.13 * sin(p * PI), 0.5, extend);
            const path = [project(i, head, center - half), project(i, head, center + half)];
            const width = 4.6 + 3 * b + 2.1 * step(0.9, 1.25, t - 0.23 * ridge);
            const close = ease(0.98 + ridge * 0.36 + 0.08 * c, 1.42 + ridge * 0.36 + 0.08 * c, t);
            let strip;
            if (close > 0) {
                const du = mix(0.006, 0.5 / lanes + 0.009, close);
                const left = Math.max(0, head - du);
                const right = Math.min(1, head + du);
                strip = [project(i, left, center - half), project(i, right, center - half),
                    project(i, right, center + half), project(i, left, center + half)];
            }
            return {path, width: width * (1 - close), depth: path[0][2], energy: step(0.03, 0.3, p), strip};
        });
    }

    // 回旋入页：光带绕中心转动，分流至上下两边，再向折页中线合拢。
    function whirl(t) {
        const turn = out(portion(0, 1.27, t));
        const roll = -0.63 * (1 - ease(0.4, 1.25, t));
        drawBeams(t, 1.69, 1.92, ({i, v, a, b, c, d}) => {
            const bottom = v >= 0.5;
            const u = (2 * v) % 1;
            const sector = (i + u) / faces.length;
            const lag = 0.145 * c + 0.08 * Math.abs(sector * 2 - 1);
            const follow = ease(0.35 + lag, 1.12 + lag, t);
            const alignment = ease(1.08 + 0.27 * sector, 1.48 + 0.27 * sector, t);
            const end = ease(1.26 + 0.28 * sector, 1.6 + 0.28 * sector + 0.03 * d, t);
            const radius = 465 + 198 * a + 104 * (1 - turn);
            const phase = (bottom ? 3 - sector : 1 + sector) * PI - 5.9 * (1 - turn) + 0.5 * (d - 0.5);
            const sign = bottom ? -1 : 1;
            const begin = bottom ? 1 : 0;
            const anchor = point(i, u, begin);
            const shift = -sign * (0.19 + 0.19 * b) * (1 - alignment);
            const endpoint = point(i, clamp(u + shift), begin + sign * alignment * 0.5);
            const arc = sin(PI * follow);
            const path = [0, 0.25, 0.5, 0.75, 1].map(s => {
                const angle = phase + (s - 0.5) * (0.16 + 0.24 * d);
                const depth = radius * sin(angle);
                const x = radius * cos(angle);
                const y = 0.53 * depth + (b - 0.5) * 276;
                const k = 1 / (1 - depth / 2510);
                const sx = 512 + (x * cos(roll) - y * sin(roll)) * k;
                const sy = 512 + (x * sin(roll) + y * cos(roll)) * k;
                const dest = lerp(endpoint, anchor, s);
                return [mix(sx, dest[0], follow) - arc * 153 * sin(angle),
                    mix(sy, dest[1], follow) + arc * 108 * cos(angle), depth * (1 - follow)];
            });
            const depth = path[2][2];
            const energy = step(0.01 + 0.21 * b, 0.24 + 0.22 * b, t);
            let strip;
            if (end > 0) {
                const du = mix(0.012, 1 / lanes + 0.01, end);
                const left = Math.max(0, u - du);
                const right = Math.min(1, u + du);
                const finish = begin + sign * 0.505 * alignment;
                strip = [point(i, left, begin), point(i, right, begin),
                    point(i, clamp(right + shift), finish), point(i, clamp(left + shift), finish)];
            }
            return {path, width: (6.6 + 3 * a + 2.5 * depth / 680) * (1 - end), depth, energy, strip, stripDepth: v};
        });
    }

    function startDrawing() {
        const canvas = document.createElement("canvas");
        ctx = canvas.getContext("2d");
        if (!ctx || !svg.animate) {
            return;
        }
        // 画布为标志留出一圈运动空间。限制高分屏上的绘制量，结束后只保留原 SVG。
        const size = Math.min(1024, Math.ceil(innerHeight * 0.48 * window.devicePixelRatio));
        canvas.width = canvas.height = size;
        ctx.scale(size / 2048, size / 2048);
        ctx.translate(512, 512);
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        svg.after(canvas);
        // 共用 SVG 的动画时间轴。内核就绪时修改 playbackRate 即可同步快进画布。
        const clock = svg.animate([{opacity: 0}, {opacity: 0, offset: 0.97}, {opacity: 1}], duration);
        let frame;
        const cleanup = () => {
            cancelAnimationFrame(frame);
            canvas.remove();
            ctx = null;
        };
        clock.finished.then(cleanup, cleanup);
        const drawFrame = () => {
            ctx.clearRect(-512, -512, 2048, 2048);
            render(clock.currentTime / 1000);
            frame = requestAnimationFrame(drawFrame);
        };
        frame = requestAnimationFrame(drawFrame);
    }

    if (!render) {
        setupStreaks();
    }
    return {
        start() {
            if (svg.classList.contains("started")) {
                return;
            }
            svg.classList.add("started");
            if (render) {
                startDrawing();
            }
        },
        finish() {
            const animations = svg.getAnimations({subtree: true});
            if (!animations.length) {
                return 0;
            }
            // 后台窗口可能推迟首帧，按实际播放时间收尾，最多等待 200ms。
            const remaining = duration - Math.max(...animations.map(animation => animation.currentTime || 0));
            if (remaining <= 0) {
                return 0;
            }
            const delay = Math.min(remaining, 200);
            animations.forEach(animation => {
                animation.playbackRate = remaining / delay;
            });
            return delay;
        },
    };
})();
