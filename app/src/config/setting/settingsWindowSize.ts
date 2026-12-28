export type SettingsWindowSize = {
    width: number;
    height: number;
};

const MIN_SETTINGS_WINDOW_WIDTH = 493;
const MIN_SETTINGS_WINDOW_HEIGHT = 376;
const INLINE_SETTINGS_WIDTH = 900;
const INLINE_SETTINGS_MAX_WIDTH = 1280;
const INLINE_SETTINGS_HEIGHT_RATIO = 0.9;

const fitInWorkArea = (value: number, available: number, minimum: number): number => {
    const max = Math.max(0, available);
    const min = Math.min(minimum, max);
    return Math.round(Math.min(max, Math.max(min, value)));
};

/**
 * Default size of an independent settings window when no saved geometry exists.
 * It mirrors the inline settings dialog in the main window and then fits the
 * result into the current display work area.
 */
export const computeDefaultSettingsWindowSize = (
    viewportWidth: number,
    viewportHeight: number,
    workAreaWidth: number,
    workAreaHeight: number,
): SettingsWindowSize => {
    const inlineWidth = Math.min(
        INLINE_SETTINGS_MAX_WIDTH,
        Math.max(viewportWidth * 0.7, Math.min(viewportWidth * 0.9, INLINE_SETTINGS_WIDTH)),
    );
    const inlineHeight = viewportHeight * INLINE_SETTINGS_HEIGHT_RATIO;
    return {
        width: fitInWorkArea(inlineWidth, workAreaWidth, MIN_SETTINGS_WINDOW_WIDTH),
        height: fitInWorkArea(inlineHeight, workAreaHeight, MIN_SETTINGS_WINDOW_HEIGHT),
    };
};
