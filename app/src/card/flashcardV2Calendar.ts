export const flashcardV2ReviewDay = (now: number) => {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return {reviewDayStart: start.getTime(), reviewDayEnd: end.getTime()};
};

export const flashcardV2LocalDateTime = (value: number) => {
    const date = new Date(value);
    return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

// 按本地日历改期，跨夏令时时保持本地时分。
export const flashcardV2DueAfterDays = (now: number, days: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setSeconds(0, 0);
    return date.getTime();
};

// 在本地日历上分配日期，再按接口上限拆批，避免跨批次重新计算每日数量。
export const flashcardV2DueBatches = (cardIDs: string[], due: number, batchSize: number, spreadFrom?: number) => {
    const dayNumber = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
    const days = spreadFrom === undefined ? 1 : dayNumber(new Date(due)) - dayNumber(new Date(spreadFrom)) + 1;
    const count = Math.min(days, cardIDs.length);
    const limit = Math.max(1, batchSize);
    const batches: {cardIDs: string[], due: number}[] = [];
    for (let index = 0; index < count; index++) {
        const start = Math.floor(index * cardIDs.length / count);
        const end = Math.floor((index + 1) * cardIDs.length / count);
        const offset = count === 1 ? 0 : -Math.round((count - 1 - index) * (days - 1) / (count - 1));
        const time = offset === 0 ? due : flashcardV2DueAfterDays(due, offset);
        for (let pos = start; pos < end; pos += limit) {
            batches.push({cardIDs: cardIDs.slice(pos, Math.min(pos + limit, end)), due: time});
        }
    }
    return batches;
};
