// 动画只在页面加载时选取一次。进度变化和上次退出等待结束都沿用同一次选择。
window.bootLogo = (() => {
    const svg = document.querySelector("#bg svg");
    const drawings = {pen, links, ink, pixels, origami, orbit, ridges};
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
    const outline = [...top, ...low.slice().reverse(), top[0]];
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
        ctx.moveTo(...points[0]);
        for (let i = 1; i < points.length; i++) {
            ctx.lineTo(...points[i]);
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
    const line = (points, ink, width, strength = 1) => {
        if (width <= 0 || strength <= 0) {
            return;
        }
        ctx.save();
        ctx.globalAlpha *= clamp(strength);
        draw(points, false);
        ctx.strokeStyle = ink;
        ctx.lineWidth = width;
        ctx.stroke();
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
    const glint = (p, r, ink, strength = 1) => {
        if (r <= 0 || strength <= 0) {
            return;
        }
        const glow = ctx.createRadialGradient(...p, 0, ...p, r);
        glow.addColorStop(0, ink);
        glow.addColorStop(1, ink + "00");
        dot(p, r, glow, strength);
    };
    const clip = points => {
        draw(points);
        ctx.clip();
    };
    const gloss = (t, amount) => {
        if (t <= 0 || t >= 1) {
            return;
        }
        const x = mix(-480, 1440, t);
        const shine = ctx.createLinearGradient(x - 160, 520, x + 160, 380);
        shine.addColorStop(0, "#ffffff00");
        shine.addColorStop(0.56, "#ffffff");
        shine.addColorStop(1, "#ffffff00");
        fill(outline, shine, amount * sin(PI * t));
    };

    const lengthsByEdge = outline.slice(1).map(([x, y], i) => Math.hypot(x - outline[i][0], y - outline[i][1]));
    const perimeter = lengthsByEdge.reduce((sum, len) => sum + len, 0);
    // 一笔成形：按轮廓弧长分配描边进度，再从折页顶部填色。
    function pen(t) {
        const progress = portion(0, 1.19, t);
        const travel = mix(progress, smooth(progress), 0.48) * perimeter;
        let length = 0;
        let tip = outline[0];
        const inkFade = 1 - step(1.30, 1.88, t);
        const pulse = step(0, 0.09, t) * (1 - step(1.13, 1.32, t));
        let tipColor = hot(0);
        lengthsByEdge.forEach((len, i) => {
            const f = clamp((travel - length) / len);
            const shade = i <= 3 ? i : i <= 5 ? 3 : Math.max(0, 8 - i);
            if (f > 0) {
                tip = lerp(outline[i], outline[i + 1], f);
                tipColor = hot(shade);
                line([outline[i], tip], tipColor, 10, inkFade);
                const tail = clamp((travel - length - 254) / len);
                if (tail < f) {
                    line([lerp(outline[i], outline[i + 1], tail), tip], tipColor, 18, pulse * 0.55);
                }
            }
            length += len;
        });
        for (let i = 1; i <= 3; i++) {
            const p = step(0.48 + i * 0.115, 0.98 + i * 0.115, t);
            const end = lerp(top[i], low[i], p);
            line([top[i], end], hot(i), 6, 0.83 * inkFade * clamp(p * 12));
            dot(end, 10 * sin(p * PI), hot(i));
        }
        glint(tip, 112, tipColor, 0.52 * pulse);
        dot(tip, 23 * pulse, tipColor);
        dot(tip, 10 * pulse, "#fff8f3");
        faces.forEach((face, i) => {
            const f = out(portion(1.01 + 0.072 * i, 1.74 + 0.072 * i, t));
            if (f > 0) {
                const sheet = [face[0], face[1], lerp(face[1], face[2], f), lerp(face[0], face[3], f)];
                fill(sheet, color(i));
                line([sheet[2], sheet[3]], hot(i), 14, sin(f * PI));
            }
        });
    }

    // 双链成页：两串节点分别落在折页的上下边缘。
    function links(t) {
        const ease = step(0.38, 1.36, t);
        const strength = 1 - step(1.27, 1.85, t);
        const stretch = 0.7 + 0.3 * step(0, 0.6, t);
        const rows = [top, low].map((target, j) => target.map((to, i) => {
            const angle = 1.43 * i - 4.9 * t + 1.13 + j * PI;
            const from = [512 + (i - 2) * 267 * stretch + cos(angle) * 64, 512 + 225 * sin(angle)];
            const move = step(0.34 + 0.064 * Math.abs(i - 2), 1.21 + 0.06 * Math.abs(i - 2), t);
            const [x, y] = lerp(from, to, move);
            const opacity = step(i * 0.052, 0.23 + i * 0.052, t);
            return {p: [x, y], size: 24 + (1 - move) * 9 * cos(angle), opacity};
        }));
        const thread = (a, b, i, width, alpha) => {
            const reach = step(0.09, 0.56, t);
            const m = lerp(a.p, b.p, 0.5);
            line([lerp(m, a.p, reach), lerp(m, b.p, reach)], hot(i), width, alpha * strength * Math.min(a.opacity, b.opacity));
        };
        for (let i = 0; i < 5; i++) {
            const a = rows[0][i];
            const b = rows[1][i];
            thread(a, b, i, 5, 0.38 + 0.28 * ease);
            if (i === 4) {
                continue;
            }
            const c = rows[0][i + 1];
            const d = rows[1][i + 1];
            thread(a, c, 0, 8, 0.89);
            thread(b, d, 1, 8, 0.9);
            const expand = step(0.58, 1.10, t);
            thread(i % 2 ? a : b, i % 2 ? d : c, i, 4, 0.43 * expand);
            const panel = [a.p, c.p, d.p, b.p];
            const p = step(1.04 + 0.074 * i, 1.62 + 0.074 * i, t);
            const start = i % 2 ? 0 : 3;
            const diagonal = i % 2 ? 2 : 1;
            const v = panel[start];
            const u = panel[diagonal];
            const m = lerp(v, u, 0.5);
            fill(panel, color(i), 0.16 * expand);
            for (const k of i % 2 ? [1, 3] : [0, 2]) {
                const tip = lerp(m, panel[k], out(p));
                fill([v, u, tip], color(i), clamp(p * 3));
                fill([v, u, tip], hot(i), 0.52 * sin(p * PI));
            }
            fill(panel, color(i), step(0.68, 1, p));
        }
        rows.forEach((row, j) => row.forEach(({p, size, opacity}) => {
            const r = size * opacity * strength;
            const ink = hot(j);
            glint(p, r * 3.6, ink, 0.34);
            dot(p, r, ink);
            dot(p, 0.42 * r, "#fff5ed");
        }));
        gloss(portion(1.39, 1.99, t), 0.085);
    }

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
            const edge = hot(i);
            if (fall < 1) {
                const r = 40 * out(portion(0, 0.15, dt));
                const cy = mix(-172 - 110 * hash(i + 8), y, fall ** 2);
                const stretch = 1 + 1.9 * fall ** 2;
                const radius = r / sqrt(stretch);
                const h = r * sqrt(stretch);
                const paint = ctx.createLinearGradient(x, cy - 2.3 * h, x, cy + h);
                paint.addColorStop(0, edge + "1a");
                paint.addColorStop(0.54, edge);
                paint.addColorStop(1, body);
                ctx.beginPath();
                ctx.moveTo(x, cy - 2.35 * h);
                ctx.bezierCurveTo(x + 0.23 * radius, cy - h, x + radius, cy - 0.67 * h, x + radius, cy);
                ctx.ellipse(x, cy, radius, h, 0, 0, PI);
                ctx.bezierCurveTo(x - radius, cy - 0.67 * h, x - 0.23 * radius, cy - h, x, cy - 2.35 * h);
                ctx.fillStyle = paint;
                ctx.fill();
                dot([x - radius * 0.32, cy - h * 0.14], radius * 0.17, "#ffffff", 0.66, 1.9);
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
                ctx.globalAlpha *= 0.85 * (1 - splash) ** 2;
                ctx.beginPath();
                ctx.ellipse(x, y, w, 0.27 * w, 0, 0, tau);
                ctx.strokeStyle = edge;
                ctx.lineWidth = 9;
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
            for (const layer of [1, 0]) {
                const points = [];
                for (let px = x - 154; px <= x + 154; px += 5.5) {
                    points.push([px, wave(px, layer)]);
                }
                fill([...points, [x + 155, 1000], [x - 155, 1000]], layer === 1 ? edge : body, layer === 1 ? 0.56 : 1);
                if (layer === 0) {
                    line(points, edge, 10, 0.84 * (1 - coast));
                }
            }
            ctx.restore();
            for (let j = 0; j < 4; j++) {
                const q = clamp(s / (0.29 + 0.17 * hash(j + i)));
                const dx = (j % 2 ? 1 : -1) * (62 + 94 * hash(6 * i + j));
                const dy = 156 + 162 * hash(7 * i + j);
                dot([x + q * dx, y - dy * 4 * q * (1 - q)], (9 + 8 * hash(i + 9 * j)) * (1 - q * q), edge, 1, 1.18);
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

    // 正视投影与原 SVG 重合。折页等高，初始俯角与折角共同决定每个面的真实宽度和纵深。
    const rest = Math.asin(1 / sqrt(3));
    const height = H / cos(rest);
    const angle = PI / 3;
    const lengths = faces.map(([a, b]) => 2 * (b[0] - a[0]));
    const profile = top.map(([x, y]) => [x - 512, (y + H / 2 - 512) / sin(rest)]);
    // 反转每道折痕的纵深，左右两个峰点朝前，中线退后。仰角也取反以保持正视轮廓。
    const raisedProfile = profile.map(([x, z]) => [x, -z]);

    function drawPaper(path, {pitch, spin, bank, scale, focus, material, lift, thickness, opacity, shadow, contrast = 1, outward = false}) {
        const perspective = focus / 4400;
        const rotate = (x, y, z) => {
            const u = x * cos(spin) - z * sin(spin);
            const v = x * sin(spin) + z * cos(spin);
            const w = y * cos(pitch) + v * sin(pitch);
            return [u * cos(bank) - w * sin(bank), w * cos(bank) + u * sin(bank), v * cos(pitch) - y * sin(pitch)];
        };
        const project = (x, y, z) => {
            const [u, v, depth] = rotate(x, y, z);
            const ratio = 1 / (1 - depth * scale * perspective);
            return [512 + u * scale * ratio, 512 + (v * scale + lift) * ratio];
        };
        const edges = path.map(([x, z]) => [
            project(x, -height / 2, z + thickness / 2), project(x, height / 2, z + thickness / 2),
            project(x, -height / 2, z - thickness / 2), project(x, height / 2, z - thickness / 2),
        ]);
        ctx.save();
        ctx.globalAlpha *= opacity;
        const bottom = Math.max(...edges.flat().map(p => p[1]));
        ctx.save();
        ctx.translate(512, Math.max(1057, bottom + 76));
        ctx.scale(1.14, 0.13);
        glint([0, 0], 480, "#000000", 0.4 * shadow);
        ctx.restore();

        // 折面只在竖向折痕处相接。沿横轴从相机两侧的远端向近端绘制，按投影绕序剔除背面。
        const eye = sin(spin) * cos(pitch) - lift * rotate(1, 0, 0)[1] * perspective;
        const order = [];
        for (let i = 0; i < 4; i++) {
            if (path[i + 1][0] * scale * perspective < eye) {
                order.push(i);
            }
        }
        const split = order.length;
        for (let i = 3; i >= split; i--) {
            order.push(i);
        }
        for (const i of order) {
            const [a, d, e, h] = edges[i];
            const [b, c, f, g] = edges[i + 1];
            const dx = path[i + 1][0] - path[i][0];
            const dz = path[i + 1][1] - path[i][1];
            const len = Math.hypot(dx, dz);
            const base = [210, 63, 49].map((channel, k) => mix(channel, [59, 62, 67][k], i % 2 * contrast));
            const paint = (points, normal, gain, sky, front = false) => {
                const [p, q, r] = points;
                if ((q[0] - p[0]) * (r[1] - p[1]) <= (q[1] - p[1]) * (r[0] - p[0])) {
                    return;
                }
                const [nx, ny, nz] = rotate(...normal);
                const diffuse = Math.max(0, outward ? -0.62 * nx - 0.48 * ny + 0.62 * nz : -0.46 * nx - 0.77 * ny + 0.44 * nz);
                const rim = Math.max(0, 0.78 * nx - 0.58 * ny - 0.16 * nz);
                const light = (0.77 + diffuse * 0.36 + rim * 0.17) * gain;
                const ambient = (0.4 + 0.6 * diffuse) * (12 + 21 * (i % 2) * contrast) + sky;
                const shade = factor => "rgb(" + base.map(channel =>
                    Math.round(mix(channel, (channel * light + ambient) * factor, material))).join(",") + ")";
                if (!front) {
                    fill(points, shade(1));
                    return;
                }
                const from = lerp(a, d, 0.5);
                const to = lerp(b, c, 0.5);
                const gradient = ctx.createLinearGradient(...from, ...to);
                const right = outward === (i % 2 === 0);
                const valley = outward && (i === 1 || i === 2);
                gradient.addColorStop(right ? 0 : 1, shade(valley ? 0.57 : 1 - 0.21 * contrast));
                if (valley) {
                    gradient.addColorStop(right ? 0.14 : 0.86, shade(0.78));
                }
                gradient.addColorStop(right ? 1 : 0, shade(outward ? 1.06 : 1));
                fill(points, gradient);
            };
            paint([a, b, c, d], [-dz / len, 0, dx / len], 1, 0, true);
            paint([f, e, h, g], [dz / len, 0, -dx / len], 1, 0);
            paint([e, f, b, a], [0, -1, 0], 1.04, 19);
            paint([d, c, g, h], [0, 1, 0], 0.97, 13);
            if (i === 0) {
                paint([e, a, d, h], [-1, 0, 0], 0.76, 0);
            } else if (i === 3) {
                paint([b, f, g, c], [1, 0, 0], 0.76, 0);
            }
        }
        ctx.restore();
    }

    const settle = (p, extra) => step(0, 0.81, p) * (1 + extra) - step(0.81, 1, p) * extra;

    // 一纸三折。
    function origami(t) {
        const start = out(portion(0, 0.34, t));
        const turn = step(0.04, 1.58, t);
        const move = settle(portion(0.20, 1.53, t), 0.036);
        const left = settle(portion(0.31, 1.70, t), 0.023);
        const right = settle(portion(0.42, 1.83, t), 0.022);
        const shade = 1 - step(1.15, 1.86, t);
        // 四段纸面各自保持边长，仅改变折痕两侧的夹角。
        const angles = [move - 2 * left, move, -move, -move + 2 * right];
        const path = [[0, 0]];
        angles.forEach((part, i) => {
            path.push([path[i][0] + lengths[i] * cos(part * angle),
                path[i][1] + lengths[i] * sin(part * angle)]);
        });
        const cx = path[2][0];
        const cz = path[2][1] - profile[2][1] * move;
        const shape = path.map(([x, z]) => [x - cx, z - cz]);
        const progress = step(0.39, 1.58, t);
        drawPaper(shape, {
            thickness: 28 * shade, opacity: start, shadow: shade * (0.55 + 0.3 * start),
            pitch: rest - 0.32 * (1 - turn) + 0.28 * sin(PI * turn),
            spin: -0.86 * (1 - turn),
            bank: -0.14 * (1 - turn),
            scale: 0.67 + 0.33 * progress - 0.06 * (1 - start),
            focus: shade * 0.95, material: shade, lift: 86 * (1 - start),
            contrast: step(0.38, 1.19, t),
        });
    }

    // 环绕定格和双脊外凸沿用同一段运镜，只改变折痕和观察方向。
    function orbit(t, outward = false) {
        const start = out(portion(0, 0.31, t));
        const p = portion(0, 1.83, t);
        const turn = 0.68 * smooth(p) + 0.32 * out(p);
        const rise = sin(PI * turn);
        const shade = 1 - step(outward ? 1.48 : 1.24, 1.90, t);
        const elevation = rest + (1 - turn) * 0.20 + 0.44 * rise;
        drawPaper(outward ? raisedProfile : profile, {
            thickness: 90 * shade, opacity: start, shadow: shade * 0.88,
            pitch: outward ? -elevation : elevation,
            spin: -2.87 * (1 - turn),
            bank: 0.13 * (1 - turn) - 0.19 * rise,
            scale: 0.85 + 0.15 * turn + 0.22 * rise,
            focus: 1.46 * shade, material: shade, lift: 45 * (1 - start) - 28 * rise, outward,
        });
    }

    function ridges(t) {
        orbit(t, true);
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
