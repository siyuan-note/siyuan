export const flashcardV2ConflictSummary = (payload: unknown, language: Record<string, string>,
    versions: unknown[] = [payload], entityType?: string) => {
    const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" &&
        !Array.isArray(value) ? value as Record<string, unknown> : {};
    const value = object(payload);
    const compared = versions.map(object);
    const fields = [
        ["name", "name"],
        ["newLimit", "flashcardNewCardLimit"],
        ["reviewLimit", value.includeNewInReviewLimit === true ? "flashcardDailyTotalLimit" : "flashcardReviewCardLimit"],
        ["requestRetention", "flashcardTargetRetention"],
    ];
    if (entityType === "cardSourceRef" && compared.every(version => !("entityID" in version) || version.entityType === "block")) {
        fields.push(["entityID", "targetBlockID"]);
    }
    return fields.flatMap(([key, label]) => {
        const field = value[key];
        if (!language[label] || !compared.some(version =>
            typeof version[key] === "string" || typeof version[key] === "number")) { return []; }
        const present = Object.prototype.hasOwnProperty.call(value, key);
        const different = compared.some(version => (key === "reviewLimit" &&
            Boolean(version.includeNewInReviewLimit) !== Boolean(value.includeNewInReviewLimit)) ||
            Object.prototype.hasOwnProperty.call(version, key) !== present ||
            JSON.stringify(version[key]) !== JSON.stringify(field));
        return [{label: language[label], different, value: !present ? language.flashcardConflictMissingValue :
            typeof field === "string" || typeof field === "object" ? JSON.stringify(field) : String(field)}];
    });
};

export class FlashcardV2ConflictProgress {
    private completed = 0;

    public get count() {
        return this.completed;
    }

    public async resolve(count: number, save: (index: number) => Promise<boolean>) {
        while (this.completed < count) {
            if (!await save(this.completed)) { return false; }
            this.completed++;
        }
        return true;
    }
}
