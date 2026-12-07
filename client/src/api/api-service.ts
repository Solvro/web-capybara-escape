import type {
  CreateLevelInput,
  CreateScreenSequenceInput,
  LevelSummary,
  QuestionDocument,
  QuestionNode,
  ScreenSequenceDto,
  UpdateScreenSequenceInput,
} from "@capybara/shared";

import { getApiToken } from "@/lib/runtime-config";

import api from "./api";

const ApiService = {
  headerWithAuth: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${getApiToken()}`,
  },

  async getLevels(): Promise<LevelSummary[]> {
    const response = await api.get<{ levels: LevelSummary[] }>("/api/levels", {
      headers: this.headerWithAuth,
    });
    return response.data.levels;
  },
  async getLevel(slug: string) {
    const response = await api.get(`/api/levels/${encodeURIComponent(slug)}`, {
      headers: this.headerWithAuth,
    });
    return response.data.level;
  },

  async sendRoom(createLevelInput: CreateLevelInput) {
    return await api.post(
      "/api/admin/levels",
      {
        slug: createLevelInput.slug,
        name: createLevelInput.name,
        data: createLevelInput.data,
        isPublished: createLevelInput.isPublished,
      },
      { headers: this.headerWithAuth },
    );
  },
  async updateRoom(slug: string, levelData: CreateLevelInput) {
    return await api.put(
      `/api/admin/levels/${slug}`,
      {
        slug: levelData.slug,
        name: levelData.name,
        data: levelData.data,
        isPublished: levelData.isPublished,
      },
      { headers: this.headerWithAuth },
    );
  },

  async getQuestions(): Promise<QuestionDocument[]> {
    const response = await api.get<{ questions: QuestionDocument[] }>(
      "/api/questions",
    );
    return response.data.questions;
  },

  async createQuestion(question: QuestionNode): Promise<QuestionDocument> {
    const { data } = await api.post<{ question: QuestionDocument }>(
      "/api/admin/questions",
      { question },
      { headers: this.headerWithAuth },
    );
    return data.question;
  },

  async getSchemes() {
    const { data } = await api.get<{ screenSequences: ScreenSequenceDto[] }>(
      "/api/screen-sequences",
    );
    return data.screenSequences;
  },
  async createScheme(input: CreateScreenSequenceInput) {
    const { data } = await api.post<{ screenSequence: ScreenSequenceDto }>(
      "/api/admin/screen-sequences",
      input,
      { headers: this.headerWithAuth },
    );
    return data.screenSequence;
  },
  async updateScheme(slug: string, input: UpdateScreenSequenceInput) {
    const { data } = await api.put<{ screenSequence: ScreenSequenceDto }>(
      `/api/admin/screen-sequences/${encodeURIComponent(slug)}`,
      input,
      { headers: this.headerWithAuth },
    );
    return data.screenSequence;
  },
  async deleteScheme(slug: string) {
    await api.delete(
      `/api/admin/screen-sequences/${encodeURIComponent(slug)}`,
      { headers: this.headerWithAuth },
    );
  },
};

export default ApiService;
