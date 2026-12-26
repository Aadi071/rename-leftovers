import type { LanguagePlugin } from "../types.js";
import { patterns } from "./patterns.js";

export const javascript: LanguagePlugin = {
  extensions: [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte", ".astro"],
  comments: ["//"],
  declares: patterns(
    /\b(?:const|let|var|function\*?|class|interface|type|enum|namespace)\s+NAME/,
    // const { NAME } = ...
    /\b(?:const|let|var)\s*[[{][^=]*NAME[^=]*[\]}]\s*=/,
    // A field, a key or an assignment at the start of the line
    /^\s*(?:export\s+)?(?:(?:public|private|protected|static|readonly|abstract|override|declare|accessor|async|get|set)\s+)*[#"']?NAME["']?\s*[?!]?\s*(?::(?!:)|=(?![=>]))/,
    // A method with its body
    /^\s*(?:(?:public|private|protected|static|override|async|get|set|\*)\s*)*#?NAME\s*(?:<[^>]*>)?\((?:[^()]|\([^()]*\))*\)\s*(?::[^=]*)?\{\s*$/,
    /^\s*(?:(?:public|private|protected|static|abstract|override|async|get|set)\s+)+#?NAME\s*[(<]/,
    // A parameter with a type, or a key inside the line
    /[({,]\s*(?:\.\.\.)?["']?NAME["']?\s*\??\s*:(?!:)/,
    // A parameter without a type
    /(?<!\b(?:if|while|switch|for|with)\s*)\(\s*(?:[^()]*,\s*)?(?:\.\.\.)?NAME\s*(?:=[^()]*)?(?:,[^()]*)?\)\s*(?:=>|\{)/,
    /\bfunction\b[^(]*\([^)]*NAME/,
    /(?:^|[\s(,=])NAME\s*=>/,
  ),
};
