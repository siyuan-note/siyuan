const unitsPerYuan = 100000000n;
const unitsPerFen = 1000000n;

export const formatBuiltinAIMoney = (units: string, exact = false) => {
    const signed = BigInt(units);
    const amount = signed < 0n ? -signed : signed;
    const prefix = signed < 0n ? "−¥" : "¥";
    const integer = (amount / unitsPerYuan).toString();
    const fullFraction = (amount % unitsPerYuan).toString().padStart(8, "0");
    if (!exact && amount > 0n && amount < unitsPerFen) {
        return prefix + "<0.01";
    }
    const fraction = exact ? fullFraction.replace(/0+$/, "").padEnd(2, "0") : fullFraction.slice(0, 2);
    return `${prefix}${integer}.${fraction}`;
};
