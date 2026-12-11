import { LingoDotDevEngine } from "lingo.dev/sdk";

let cachedEngine: LingoDotDevEngine | null = null;

function getLingoEngine(): LingoDotDevEngine {
    if (!cachedEngine) {
        const apiKey = process.env.LINGO_API_KEY;
        if (!apiKey) {
            throw new Error("CRITICAL: LINGO_API_KEY environment variable is missing.");
        }
        cachedEngine = new LingoDotDevEngine({ apiKey });
    }
    return cachedEngine;
}

const LINGO_TIMEOUT_MS = 30000;
const LOCALE_PATTERN = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/;

export class LingoValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "LingoValidationError";
    }
}

export interface QuizQuestion {
    question: string;
    options: string[];
    correctAnswer: string;
    explanation: string;
}

export interface LocalizeOptions {
    throwOnError?: boolean;
    signal?: AbortSignal;
}

export interface StudyLocalizationResult {
    localizedDocs: string;
    quiz: QuizQuestion[];
    language: string;
    translationWarning?: string;
}

export function normalizeLocale(locale: string): string {
    return locale.trim().replace(/_/g, "-").toLowerCase();
}

export function isValidLocale(locale: string): boolean {
    const normalized = normalizeLocale(locale);
    return normalized.length > 0 && LOCALE_PATTERN.test(normalized);
}

export function isValidQuizQuestion(value: unknown): value is QuizQuestion {
    if (!value || typeof value !== "object") return false;
    const candidate = value as Record<string, unknown>;
    return (
        typeof candidate.question === "string" &&
        candidate.question.trim().length > 0 &&
        Array.isArray(candidate.options) &&
        candidate.options.length > 0 &&
        candidate.options.every((opt) => typeof opt === "string") &&
        typeof candidate.correctAnswer === "string" &&
        typeof candidate.explanation === "string"
    );
}

function normalizeSourceLocale(sourceLanguage: string | null | undefined): string | null {
    if (typeof sourceLanguage !== "string") return null;
    const trimmed = sourceLanguage.trim().replace(/_/g, "-");
    return trimmed.length > 0 ? trimmed : null;
}

function isEnglishLocale(locale: string): boolean {
    const normalized = normalizeLocale(locale);
    return normalized === "en" || normalized === "en-us";
}

function isSameLocale(sourceLocale: string | null | undefined, targetLocale: string): boolean {
    if (!sourceLocale) return false;
    if (isEnglishLocale(sourceLocale) && isEnglishLocale(targetLocale)) return true;
    return normalizeLocale(sourceLocale) === normalizeLocale(targetLocale);
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}

async function withTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    ms: number,
    label: string,
    externalSignal?: AbortSignal
): Promise<T> {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const onExternalAbort = () => {
        controller.abort();
    };

    if (externalSignal) {
        if (externalSignal.aborted) {
            controller.abort();
            throw new Error(`${label} was cancelled`);
        }
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
            controller.abort();
            reject(new Error(`${label} timed out after ${ms}ms`));
        }, ms);
    });

    try {
        return await Promise.race([operation(controller.signal), timeoutPromise]);
    } finally {
        if (timeoutId !== undefined) {
            clearTimeout(timeoutId);
        }
        if (externalSignal) {
            externalSignal.removeEventListener("abort", onExternalAbort);
        }
    }
}

export class LingoService {
    static async localizeDocs(
        markdown: string,
        targetLanguage: string,
        sourceLanguage: string | null = "en",
        options: LocalizeOptions = {}
    ): Promise<string> {
        const normalizedTarget = targetLanguage.trim().replace(/_/g, "-");
        const normalizedSource = normalizeSourceLocale(sourceLanguage);

        if (!markdown || !markdown.trim()) {
            return markdown;
        }

        if (!isValidLocale(normalizedTarget)) {
            const err = new LingoValidationError(`Invalid target locale: "${targetLanguage}".`);
            if (options.throwOnError) throw err;
            console.error("[Lingo]", err.message);
            return markdown;
        }

        if (normalizedSource && !isValidLocale(normalizedSource)) {
            const err = new LingoValidationError(`Invalid source locale: "${sourceLanguage}".`);
            if (options.throwOnError) throw err;
            console.error("[Lingo]", err.message);
            return markdown;
        }

        if (isSameLocale(normalizedSource, normalizedTarget)) {
            return markdown;
        }

        try {
            console.log(
                `[Lingo] Translating docs (${markdown.length} chars): ${normalizedSource ?? "auto"} -> ${normalizedTarget}`
            );

            const engine = getLingoEngine();
            const translatedText = await withTimeout(
                (signal) =>
                    engine.localizeText(
                        markdown,
                        {
                            sourceLocale: normalizedSource,
                            targetLocale: normalizedTarget,
                        },
                        undefined,
                        signal
                    ),
                LINGO_TIMEOUT_MS,
                "Lingo docs translation",
                options.signal
            );

            if (!isNonEmptyString(translatedText)) {
                throw new Error("Lingo.dev returned empty documentation text.");
            }

            return translatedText;
        } catch (error: any) {
            console.error("[Lingo] Docs translation error:", error?.message || error);
            if (options.throwOnError) {
                throw error;
            }
            return markdown;
        }
    }

    static async localizeQuiz(
        quiz: QuizQuestion[],
        targetLanguage: string,
        sourceLanguage: string | null = "en",
        options: LocalizeOptions = {}
    ): Promise<QuizQuestion[]> {
        const normalizedTarget = targetLanguage.trim().replace(/_/g, "-");
        const normalizedSource = normalizeSourceLocale(sourceLanguage);

        if (!Array.isArray(quiz) || quiz.length === 0) {
            return [];
        }

        if (!isValidLocale(normalizedTarget)) {
            const err = new LingoValidationError(`Invalid target locale: "${targetLanguage}".`);
            if (options.throwOnError) throw err;
            console.error("[Lingo]", err.message);
            return quiz;
        }

        if (normalizedSource && !isValidLocale(normalizedSource)) {
            const err = new LingoValidationError(`Invalid source locale: "${sourceLanguage}".`);
            if (options.throwOnError) throw err;
            console.error("[Lingo]", err.message);
            return quiz;
        }

        if (isSameLocale(normalizedSource, normalizedTarget)) {
            return quiz;
        }

        const validQuiz = quiz.filter(isValidQuizQuestion);
        if (validQuiz.length === 0) {
            return [];
        }

        try {
            console.log(
                `[Lingo] Translating quiz (${validQuiz.length} questions): ${normalizedSource ?? "auto"} -> ${normalizedTarget}`
            );

            // Preserve correctAnswer index so exact option matching never breaks after translation.
            // Use top-level keys (q_0, q_1, ...) so the SDK can batch large quizzes naturally.
            const payloadObject: Record<string, Record<string, unknown>> = {};
            const prepared = validQuiz.map((q, idx) => {
                const answer = q.correctAnswer.trim();
                let correctIndex = q.options.findIndex((opt) => opt.trim() === answer);
                if (correctIndex === -1) {
                    const lowerAnswer = answer.toLowerCase();
                    correctIndex = q.options.findIndex(
                        (opt) => opt.trim().toLowerCase() === lowerAnswer
                    );
                }

                const key = `q_${idx}`;
                payloadObject[key] =
                    correctIndex >= 0
                        ? {
                              question: q.question,
                              options: q.options,
                              explanation: q.explanation,
                          }
                        : {
                              question: q.question,
                              options: q.options,
                              correctAnswer: q.correctAnswer,
                              explanation: q.explanation,
                          };

                return { key, correctIndex, original: q };
            });

            const engine = getLingoEngine();
            const result = await withTimeout(
                (signal) =>
                    engine.localizeObject(
                        payloadObject,
                        {
                            sourceLocale: normalizedSource,
                            targetLocale: normalizedTarget,
                        },
                        undefined,
                        signal
                    ),
                LINGO_TIMEOUT_MS,
                "Lingo quiz translation",
                options.signal
            );

            if (!result || typeof result !== "object") {
                throw new Error("Lingo.dev returned an invalid quiz payload.");
            }

            return prepared.map((entry) => {
                const translated = result[entry.key] as Record<string, unknown> | undefined;
                if (!translated || typeof translated !== "object") {
                    throw new Error(`Missing translated quiz item for ${entry.key}.`);
                }

                const translatedQuestion = translated.question;
                const translatedExplanation = translated.explanation;
                const translatedOptions = translated.options;

                const hasValidOptions =
                    Array.isArray(translatedOptions) &&
                    translatedOptions.length === entry.original.options.length &&
                    translatedOptions.every(isNonEmptyString);

                if (
                    !isNonEmptyString(translatedQuestion) ||
                    !isNonEmptyString(translatedExplanation) ||
                    !hasValidOptions
                ) {
                    throw new Error(`Malformed translated quiz item for ${entry.key}.`);
                }

                let mappedCorrectAnswer: string;
                if (entry.correctIndex >= 0) {
                    const indexedOption = translatedOptions[entry.correctIndex];
                    if (!isNonEmptyString(indexedOption)) {
                        throw new Error(`Missing mapped correct option for ${entry.key}.`);
                    }
                    mappedCorrectAnswer = indexedOption;
                } else if (isNonEmptyString(translated.correctAnswer)) {
                    mappedCorrectAnswer = translated.correctAnswer;
                } else {
                    throw new Error(`Missing translated correctAnswer for ${entry.key}.`);
                }

                return {
                    question: translatedQuestion,
                    options: translatedOptions,
                    correctAnswer: mappedCorrectAnswer,
                    explanation: translatedExplanation,
                };
            });
        } catch (error: any) {
            console.error("[Lingo] Quiz translation error:", error?.message || error);
            if (options.throwOnError) {
                throw error;
            }
            return validQuiz;
        }
    }

    static async localizeStudyContent(
        docs: string,
        quiz: QuizQuestion[],
        targetLanguage: string,
        sourceLanguage: string | null = "en",
        options: LocalizeOptions = {}
    ): Promise<StudyLocalizationResult> {
        const normalizedTarget = normalizeLocale(targetLanguage);
        const normalizedSource = normalizeSourceLocale(sourceLanguage);
        const fallbackLanguage = normalizedSource ? normalizeLocale(normalizedSource) : "en";

        if (isSameLocale(normalizedSource, targetLanguage)) {
            return {
                localizedDocs: docs,
                quiz: Array.isArray(quiz) ? quiz : [],
                language: normalizedTarget || fallbackLanguage,
            };
        }

        const sharedController = new AbortController();
        const onExternalAbort = () => sharedController.abort();

        if (options.signal) {
            if (options.signal.aborted) {
                sharedController.abort();
            } else {
                options.signal.addEventListener("abort", onExternalAbort, { once: true });
            }
        }

        const runBothStrict = async (): Promise<StudyLocalizationResult> => {
            const docsPromise = this.localizeDocs(docs, targetLanguage, sourceLanguage, {
                throwOnError: true,
                signal: sharedController.signal,
            }).catch((err) => {
                sharedController.abort();
                throw err;
            });

            const quizPromise = this.localizeQuiz(quiz, targetLanguage, sourceLanguage, {
                throwOnError: true,
                signal: sharedController.signal,
            }).catch((err) => {
                sharedController.abort();
                throw err;
            });

            const [localizedDocs, localizedQuiz] = await Promise.all([docsPromise, quizPromise]);

            return {
                localizedDocs,
                quiz: localizedQuiz,
                language: normalizedTarget,
            };
        };

        try {
            return await runBothStrict();
        } catch (error: any) {
            if (options.throwOnError) {
                throw error;
            }

            console.error(
                "[Lingo] Study content localization failed; falling back atomically to source language:",
                error?.message || error
            );

            return {
                localizedDocs: docs,
                quiz: Array.isArray(quiz) ? quiz : [],
                language: fallbackLanguage,
                translationWarning:
                    "Translation service could not complete localization right now. Showing content in English — you can retry translating anytime.",
            };
        } finally {
            if (options.signal) {
                options.signal.removeEventListener("abort", onExternalAbort);
            }
        }
    }
}