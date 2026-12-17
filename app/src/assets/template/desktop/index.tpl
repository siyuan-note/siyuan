<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport"
          content="width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover, user-scalable=no">
    <title>SiYuan</title>
    <link rel="preload" as="script" href="/stage/protyle/js/lute/lute.min.js?v=SIYUAN_VERSION">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
    <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
    <link rel="apple-touch-icon" href="../../icon.png">
    <script src="../../protyle/js/pdf/pdf.min.mjs?v=6.4.299-siyuan.1" type="module"></script>
</head>
<body class="fn__flex-column" aria-busy="true">
<div id="loading" class="app-loading b3-dialog--open" role="status">
    <img style="position: absolute;width: 24vh;" src="../../icon.svg">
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
</body>
</html>
