const settleDockAnimations = async () => {
    await new Promise(resolve => setTimeout(resolve, 350));
    let frame;
    let timer;
    let stopped = false;
    try {
        await Promise.race([new Promise((_, reject) => {
            // 渲染暂停时帧回调可能不执行，超时不能依赖下一帧。
            timer = setTimeout(() => {
                const docks = Array.from(document.querySelectorAll(".dock")).map(element => ({
                    id: element.id,
                    className: element.className,
                    opacity: getComputedStyle(element).opacity,
                    transform: getComputedStyle(element).transform,
                }));
                const active = document.getAnimations().filter(animation => animation.pending || animation.playState === "running")
                    .map(animation => ({state: animation.playState, pending: animation.pending,
                        target: animation.effect?.target?.outerHTML?.slice(0, 200), timing: animation.effect?.getTiming?.(),
                        timeline: animation.timeline?.constructor?.name, currentTime: String(animation.currentTime)}));
                reject(new Error(`dock animations did not settle within five seconds: ${JSON.stringify(docks)}; active: ${JSON.stringify(active)}`));
            }, 5000);
        }), (async () => {
            let idleFrames = 0;
            while (!stopped && idleFrames < 2) {
                // 跟随动画在下一帧建立；连续空闲帧也覆盖 finished 回调中的状态清理。
                await new Promise(resolve => {
                    frame = requestAnimationFrame(resolve);
                });
                // 滚动驱动的渐隐效果不会随时间结束，不属于面板过渡动画。
                const animations = document.getAnimations().filter(animation => animation.timeline === document.timeline);
                const closing = document.querySelector(".dock--closing");
                const active = animations.some(animation => animation.pending || animation.playState === "running");
                idleFrames = active || closing ? 0 : idleFrames + 1;
            }
        })()]);
    } finally {
        stopped = true;
        clearTimeout(timer);
        cancelAnimationFrame(frame);
    }
};

module.exports = settleDockAnimations;
