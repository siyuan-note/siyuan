<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <!-- https://electronjs.org/docs/tutorial/security#csp-meta-tag
    <meta http-equiv="Content-Security-Policy" content="script-src 'self'"/>-->
    <title>SiYuan</title>
    <link rel="preload" as="script" href="/stage/protyle/js/lute/lute.min.js?v=SIYUAN_VERSION">
    <link rel="preload" href="../../../appearance/fonts/Noto-COLRv1-2.051/Noto-COLRv1.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="../../../appearance/fonts/JetBrainsMono-2.304/JetBrainsMono-Regular.woff2" as="font" type="font/woff2" crossorigin>
    <script src="../../protyle/js/pdf/pdf.min.mjs?v=6.4.299-siyuan.1" type="module"></script>
</head>
<body class="fn__flex-column" aria-busy="true">
<div id="loading" class="app-loading b3-dialog--open" role="status">
    <img style="position: absolute;width: 24vh;" src="../../icon.svg">
    <button id="loadingRefresh"
            style="display: none;position: absolute;bottom: 16px;background: transparent;border: 1px solid #4285f4;color: #4285f4;border-radius: 6px;line-height: 20px;padding: 4px 8px;">
        Click to Refresh<br>点　击　刷　新
    </button>
</div>
<div id="toolbar" class="toolbar fn__flex"></div>
<div class="fn__flex-1 fn__flex">
    <div id="dockLeft" class="dock fn__none">
        <div class="dock__items"></div>
        <div class="dock__split fn__none"></div>
        <div class="dock__items"></div>
        <div class="fn__flex-1 dock__item--space"></div>
        <div class="dock__items"></div>
    </div>
    <div id="layouts" class="layout fn__flex-1"></div>
    <div id="dockRight" class="dock fn__none">
        <div class="dock__items"></div>
        <div class="dock__split fn__none"></div>
        <div class="dock__items"></div>
        <div class="fn__flex-1 dock__item--space"></div>
        <div class="dock__items"></div>
    </div>
</div>
<div id="status" class="fn__flex status"></div>
<div id="commonMenu" class="b3-menu fn__none">
    <div class="b3-menu__title fn__none">
        <svg class="b3-menu__icon"><use xlink:href="#iconLeft"></use></svg>
        <span class="b3-menu__label"></span>
    </div>
    <div class="b3-menu__items"></div>
</div>
<div id="message" class="b3-snackbars"></div>
<div id="tooltip" class="tooltip fn__none"></div>
<script>
    const refreshElement = document.getElementById("loadingRefresh");
    if (refreshElement) {
        refreshElement.addEventListener("click", () => window.location.reload());
        setTimeout(() => {
            refreshElement.style.display = "";
        }, 7000);
    }
</script>
</body>
</html>
