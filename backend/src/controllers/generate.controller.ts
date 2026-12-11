import { Request, Response } from "express";
import { ArchitectureService } from "../services/architecture.service";
import { GeminiService } from "../services/gemini.service";
import {
    LingoService,
    LingoValidationError,
    isValidLocale,
    isValidQuizQuestion,
} from "../services/lingo.service";

export const generateArchitecture = async (req: Request, res: Response) => {
    try {
        const { prompt, targetLanguage = "en", studyMode = false } = req.body ?? {};

        if (typeof prompt !== "string" || !prompt.trim()) {
            return res.status(400).json({ error: "A non-empty prompt string is required." });
        }

        if (typeof targetLanguage !== "string" || !isValidLocale(targetLanguage)) {
            return res.status(400).json({ error: "A valid targetLanguage locale code is required." });
        }

        const userId = (req as any).user ? (req as any).user.id : null;

        const result = await ArchitectureService.buildAndLocalize(
            prompt.trim(),
            targetLanguage.trim(),
            userId,
            Boolean(studyMode)
        );

        res.status(200).json(result);
    } catch (error: any) {
        console.error("Generation Error:", error);
        if (error instanceof LingoValidationError) {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({
            error: error?.message || "An unexpected error occurred during generation.",
        });
    }
};

export const generateQuiz = async (req: Request, res: Response) => {
    try {
        const { code, targetLanguage = "en", existingQuestions = [] } = req.body ?? {};

        if (typeof code !== "string" || !code.trim()) {
            return res
                .status(400)
                .json({ error: "Terraform code is required to generate a quiz." });
        }

        if (typeof targetLanguage !== "string" || !isValidLocale(targetLanguage)) {
            return res.status(400).json({ error: "A valid targetLanguage locale code is required." });
        }

        if (
            !Array.isArray(existingQuestions) ||
            !existingQuestions.every((q) => typeof q === "string")
        ) {
            return res
                .status(400)
                .json({ error: "existingQuestions must be an array of strings." });
        }

        const result = await GeminiService.generateMoreQuestions(code, existingQuestions);
        const localizedQuiz = await LingoService.localizeQuiz(
            Array.isArray(result.quiz) ? result.quiz : [],
            targetLanguage.trim(),
            "en",
            { throwOnError: true }
        );

        res.status(200).json({ quiz: localizedQuiz });
    } catch (error: any) {
        console.error("Quiz Generation Error:", error);
        if (error instanceof LingoValidationError) {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({
            error: "Failed to generate and localize additional questions. Please try again.",
        });
    }
};

export const translateContent = async (req: Request, res: Response) => {
    try {
        const { docs, quiz = [], targetLanguage, sourceLanguage } = req.body ?? {};

        if (typeof docs !== "string" || !docs.trim()) {
            return res.status(400).json({ error: "Non-empty docs text is required." });
        }

        if (typeof targetLanguage !== "string" || !isValidLocale(targetLanguage)) {
            return res.status(400).json({ error: "A valid targetLanguage locale code is required." });
        }

        let normalizedSource: string | null = null;
        if (sourceLanguage !== undefined && sourceLanguage !== null) {
            if (typeof sourceLanguage !== "string") {
                return res.status(400).json({ error: "sourceLanguage must be a string." });
            }
            if (sourceLanguage.trim()) {
                if (!isValidLocale(sourceLanguage)) {
                    return res
                        .status(400)
                        .json({ error: "A valid sourceLanguage locale code is required." });
                }
                normalizedSource = sourceLanguage.trim();
            }
        }

        if (!Array.isArray(quiz) || !quiz.every(isValidQuizQuestion)) {
            return res.status(400).json({ error: "quiz must be an array of valid quiz questions." });
        }

        const result = await LingoService.localizeStudyContent(
            docs,
            quiz,
            targetLanguage.trim(),
            normalizedSource,
            { throwOnError: true }
        );

        res.status(200).json({
            localizedDocs: result.localizedDocs,
            quiz: result.quiz,
            language: result.language,
        });
    } catch (error: any) {
        console.error("Translation Error:", error);
        if (error instanceof LingoValidationError) {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({
            error: "Failed to translate content. Please try again.",
        });
    }
};