import { create } from 'zustand';
import axios from 'axios';
import type { Node, Edge } from '@xyflow/react';

interface User {
  id: string;
  email: string;
}

export interface HistoryItem {
  id: string;
  originalPrompt: string;
  targetLanguage: string;
  nodesJson: Node[];
  edgesJson: Edge[];
  terraformCode: string;
  readmeLocalized: string;
  quizJson?: QuizQuestion[];
  createdAt: string;
}

export interface CostBreakdownItem {
  component: string;
  cost: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
}

interface AppState {
  // Architecture State
  nodes: Node[];
  edges: Edge[];
  terraformCode: string;
  localizedDocs: string;
  currentLanguage: string;
  documentRevision: number;
  estimatedCost: string | null;
  costBreakdown: CostBreakdownItem[];
  quiz: QuizQuestion[];
  isGenerating: boolean;
  error: string | null;
  warning: string | null;
  
  // Additional Quiz State
  isGeneratingMore: boolean;
  generateMoreQuestions: () => Promise<void>;

  // Auth State
  user: User | null;
  token: string | null;
  isAuthenticating: boolean;
  authError: string | null;
  guestGenerations: number;
  
  // History State
  history: HistoryItem[];
  isHistoryOpen: boolean;
  
  // Actions
  generateArchitecture: (prompt: string, targetLanguage: string, studyMode: boolean) => Promise<void>;
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;

  isTranslating: boolean;
  translateExistingDocs: (targetLanguage: string) => Promise<void>;
  
  fetchHistory: () => Promise<void>;
  loadFromHistory: (item: HistoryItem) => void;
  setIsHistoryOpen: (isOpen: boolean) => void;
  
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const savedToken = localStorage.getItem('infralingo_token');
const savedUser = localStorage.getItem('infralingo_user');

const GUEST_DAILY_LIMIT = 3;

const SUPPORTED_UI_LANGUAGES = new Set([
  'en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'ru', 'uk',
  'ja', 'zh', 'ko', 'hi', 'ar', 'vi', 'tr', 'he', 'sw', 'id'
]);

const normalizeUiLanguage = (lang?: string | null): string => {
  if (!lang || typeof lang !== 'string') return 'en';
  const normalized = lang.trim().replace(/_/g, '-').toLowerCase();
  if (normalized === 'en-us') return 'en';
  return SUPPORTED_UI_LANGUAGES.has(normalized) ? normalized : 'en';
};

const getGuestGenerations = () => {
  const storedData = localStorage.getItem('infralingo_guest_data');
  const today = new Date().toDateString();

  if (storedData) {
    try {
      const { count, date } = JSON.parse(storedData);
      if (date !== today) {
        localStorage.setItem('infralingo_guest_data', JSON.stringify({ count: GUEST_DAILY_LIMIT, date: today }));
        return GUEST_DAILY_LIMIT;
      }
      return count;
    } catch {
      console.error("Corrupted local storage data, resetting guest count.");
    }
  }
  
  localStorage.setItem('infralingo_guest_data', JSON.stringify({ count: GUEST_DAILY_LIMIT, date: today }));
  return GUEST_DAILY_LIMIT;
};

export const useAppStore = create<AppState>((set, get) => ({  
  nodes: [],
  edges: [],
  terraformCode: '// Your Terraform code will appear here...',
  localizedDocs: '# Architecture Documentation\n\nGenerated docs will appear here.',
  currentLanguage: 'en',
  documentRevision: 0,
  estimatedCost: null,
  costBreakdown: [],
  quiz: [],
  isGenerating: false,
  error: null,
  warning: null,
  isGeneratingMore: false,

  user: savedUser ? JSON.parse(savedUser) : null,
  token: savedToken || null,
  isAuthenticating: false,
  authError: null,
  
  guestGenerations: getGuestGenerations(),

  history: [],
  isHistoryOpen: false,

  generateArchitecture: async (prompt: string, targetLanguage: string, studyMode: boolean) => {
    const { token, guestGenerations, user, documentRevision } = get();

    if (!user && guestGenerations <= 0) {
      set({ error: "Free generations exhausted. Please sign in to continue." });
      return;
    }

    const revisionAtStart = documentRevision;
    set({ isGenerating: true, error: null, warning: null, quiz: [] }); 
    
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      const response = await axios.post('/api/generate', 
        { prompt, targetLanguage, studyMode },
        { headers }
      );

      if (get().documentRevision !== revisionAtStart) {
        set({ isGenerating: false });
        return;
      }

      const {
        nodes,
        edges,
        code,
        docs,
        language,
        translationWarning,
        estimatedCost,
        costBreakdown,
        quiz
      } = response.data;

      const formattedCode = (typeof code === 'string' ? code : '')
        .replace(/\\n/g, '\n')
        .replace(/\\"/g, '"');

      if (!user) {
        const newCount = guestGenerations - 1;
        const today = new Date().toDateString();
        localStorage.setItem('infralingo_guest_data', JSON.stringify({ count: newCount, date: today }));
        set({ guestGenerations: newCount });
      }

      set((state) => ({ 
        nodes: Array.isArray(nodes) ? nodes : [], 
        edges: Array.isArray(edges) ? edges : [], 
        terraformCode: formattedCode,
        localizedDocs: typeof docs === 'string' ? docs : state.localizedDocs,
        currentLanguage: normalizeUiLanguage(language || targetLanguage),
        documentRevision: state.documentRevision + 1,
        estimatedCost: estimatedCost || null,
        costBreakdown: costBreakdown || [],
        quiz: Array.isArray(quiz) ? quiz : [], 
        warning: typeof translationWarning === 'string' ? translationWarning : null,
        isGenerating: false 
      }));

      if (user) {
        get().fetchHistory();
      }

    } catch (error) {
      console.error("API Error:", error);
      if (get().documentRevision !== revisionAtStart) {
        set({ isGenerating: false });
        return;
      }
      if (axios.isAxiosError(error)) {
        set({ error: error.response?.data?.error || "Failed to generate architecture.", isGenerating: false });
      } else if (error instanceof Error) {
        set({ error: error.message, isGenerating: false });
      } else {
        set({ error: "An unexpected error occurred.", isGenerating: false });
      }
    }
  },

  generateMoreQuestions: async () => {
    const { terraformCode, quiz, token, currentLanguage, documentRevision } = get();
    if (!terraformCode || terraformCode.includes('Your Terraform code will appear here')) return;

    const revisionAtStart = documentRevision;
    set({ isGeneratingMore: true, error: null });
    
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      
      const response = await axios.post('/api/generate/quiz', { 
        code: terraformCode, 
        targetLanguage: currentLanguage,
        existingQuestions: quiz.map(q => q.question) 
      }, { headers });

      if (get().documentRevision !== revisionAtStart) {
        set({ isGeneratingMore: false });
        return;
      }

      const incomingQuiz = Array.isArray(response.data?.quiz) ? response.data.quiz : [];
      set((state) => ({ 
        quiz: [...state.quiz, ...incomingQuiz], 
        isGeneratingMore: false 
      }));
    } catch (error) {
      console.error("Quiz Generation Error:", error);
      if (get().documentRevision !== revisionAtStart) {
        set({ isGeneratingMore: false });
        return;
      }
      const message = axios.isAxiosError(error)
        ? error.response?.data?.error || "Failed to generate more questions. Check your connection or quota."
        : "Failed to generate more questions. Check your connection or quota.";
      set({ error: message, isGeneratingMore: false });
    }
  },

  setNodes: (nodes) => set({ nodes }),
  setEdges: (edges) => set({ edges }),

  isTranslating: false,

  translateExistingDocs: async (targetLanguage: string) => {
    const { localizedDocs, quiz, token, user, currentLanguage, documentRevision } = get();

    if (!user) {
      set({ error: "Premium feature: Please sign in to translate on the fly." });
      return;
    }

    if (!localizedDocs || localizedDocs.includes('Generated docs will appear here')) return;

    const normalizedTarget = normalizeUiLanguage(targetLanguage);
    if (normalizedTarget === currentLanguage) return;

    const revisionAtStart = documentRevision;
    set({ isTranslating: true, error: null, warning: null });

    try {
      const response = await axios.post('/api/generate/translate', { 
        docs: localizedDocs,
        quiz: quiz,
        sourceLanguage: currentLanguage,
        targetLanguage: normalizedTarget 
      }, { headers: { Authorization: `Bearer ${token}` } });

      if (get().documentRevision !== revisionAtStart) {
        set({ isTranslating: false });
        return;
      }

      if (typeof response.data?.localizedDocs !== 'string' || !response.data.localizedDocs.trim()) {
        throw new Error("Received invalid translation response.");
      }

      set((state) => ({ 
        localizedDocs: response.data.localizedDocs,
        quiz: Array.isArray(response.data.quiz) ? response.data.quiz : [],
        currentLanguage: normalizeUiLanguage(response.data.language || normalizedTarget),
        documentRevision: state.documentRevision + 1,
        isTranslating: false 
      }));
    } catch (error) {
      console.error("Translation API Error:", error);
      if (get().documentRevision !== revisionAtStart) {
        set({ isTranslating: false });
        return;
      }
      const message = axios.isAxiosError(error)
        ? error.response?.data?.error || "Failed to translate docs. Try again."
        : "Failed to translate docs. Try again.";
      set({ error: message, isTranslating: false });
    }
  },

  setIsHistoryOpen: (isOpen) => set({ isHistoryOpen: isOpen }),

  fetchHistory: async () => {
    const { token } = get();
    if (!token) return;

    try {
      const response = await axios.get('/api/generate/architectures', {
        headers: { Authorization: `Bearer ${token}` }
      });
      set({ history: response.data });
    } catch (error) {
      console.error("Failed to fetch history:", error);
    }
  },

  loadFromHistory: (item) => {
    set((state) => ({
      nodes: item.nodesJson,
      edges: item.edgesJson,
      terraformCode: item.terraformCode,
      localizedDocs: item.readmeLocalized,
      currentLanguage: normalizeUiLanguage(item.targetLanguage),
      documentRevision: state.documentRevision + 1,
      estimatedCost: null, 
      costBreakdown: [],
      quiz: item.quizJson || [], 
      error: null,
      warning: null,
      isHistoryOpen: false 
    }));
  },

  login: async (email, password) => {
    set({ isAuthenticating: true, authError: null });
    try {
      const response = await axios.post('/api/auth/login', { email, password });
      const { token, user } = response.data;
      localStorage.setItem('infralingo_token', token);
      localStorage.setItem('infralingo_user', JSON.stringify(user));
      set({ token, user, isAuthenticating: false });
      get().fetchHistory();
    } catch (error) {
      if (axios.isAxiosError(error)) {
        set({ authError: error.response?.data?.error || "Login failed.", isAuthenticating: false });
      }
    }
  },

  register: async (email, password) => {
    set({ isAuthenticating: true, authError: null });
    try {
      const response = await axios.post('/api/auth/register', { email, password });
      const { token, user } = response.data;
      localStorage.setItem('infralingo_token', token);
      localStorage.setItem('infralingo_user', JSON.stringify(user));
      set({ token, user, isAuthenticating: false });
      get().fetchHistory();
    } catch (error) {
      if (axios.isAxiosError(error)) {
        set({ authError: error.response?.data?.error || "Registration failed.", isAuthenticating: false });
      }
    }
  },

  logout: () => {
    localStorage.removeItem('infralingo_token');
    localStorage.removeItem('infralingo_user');
    set({ token: null, user: null, history: [] });
  }
}));