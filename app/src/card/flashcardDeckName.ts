import {Constants} from "../constants";

export const getFlashcardDeckDisplayName = (deck: {name: string, legacyDeckID?: string}) =>
    deck.legacyDeckID === Constants.QUICK_DECK_ID && deck.name === "Built-in Deck" ? window.siyuan.languages.default : deck.name;
