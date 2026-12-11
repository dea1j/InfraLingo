import { AppDataSource } from "../data-source";
import { Architecture } from "../entities/Architecture";
import { GeminiService } from "./gemini.service";
import { LingoService } from "./lingo.service";

export class ArchitectureService {
    private static architectureRepo = AppDataSource.getRepository(Architecture);

    static async buildAndLocalize(prompt: string, targetLanguage: string, userId: string | null, studyMode: boolean) {
        const isPremium = userId !== null;

        if (!isPremium) {
            const lowerPrompt = prompt.toLowerCase();
            const blockedKeywords = ["gcp", "google cloud", "azure", "kubernetes", "k8s"];
            if (blockedKeywords.some(keyword => lowerPrompt.includes(keyword))) {
                throw new Error("Multi-cloud deployments (GCP/Azure) and advanced orchestrators are premium features. Please sign in to unlock them.");
            }
        }

        console.log(`Calling Gemini (Premium: ${isPremium}, Study Mode: ${studyMode}) for: "${prompt}"`);

        const geminiResult = await GeminiService.generateInfrastructure(prompt, studyMode);

        console.log(`Localizing study content to: ${targetLanguage}`);
        const localization = await LingoService.localizeStudyContent(
            geminiResult.docs || "",
            Array.isArray(geminiResult.quiz) ? geminiResult.quiz : [],
            targetLanguage,
            "en"
        );

        if (userId) {
            console.log(`Saving to database for user: ${userId}`);
            const newArchitecture = this.architectureRepo.create({
                originalPrompt: prompt,
                targetLanguage: localization.language,
                nodesJson: geminiResult.nodes,
                edgesJson: geminiResult.edges,
                terraformCode: geminiResult.code,
                readmeLocalized: localization.localizedDocs,
                quizJson: localization.quiz,
                user: { id: userId }
            });
            await this.architectureRepo.save(newArchitecture);
        }

        console.log(`Generation complete!`);

        return {
            nodes: geminiResult.nodes,
            edges: geminiResult.edges,
            code: geminiResult.code,
            docs: localization.localizedDocs,
            language: localization.language,
            ...(localization.translationWarning
                ? { translationWarning: localization.translationWarning }
                : {}),
            estimatedCost: geminiResult.estimatedCost,
            costBreakdown: geminiResult.costBreakdown,
            quiz: localization.quiz
        };
    }
}