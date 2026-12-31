import { GoogleGenAI } from "@google/genai";
import { env } from "../../config/env";
import logger from "../../config/logger";
import Employee from "../employees/employees.model";

// Claude does not take audio, so speech is written down by the Gemini key the API already has.
const MODELS = ["gemini-transcribe-1", "gemini-3.1-flash-lite"];
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_NAME_HINTS = 300;

class VoiceNotes {
  private client: GoogleGenAI | null = null;

  get isConfigured() {
    return Boolean(env.GEMINI_API_KEY);
  }

  private get ai() {
    this.client ??= new GoogleGenAI({
      apiKey: env.GEMINI_API_KEY,
      httpOptions: { timeout: REQUEST_TIMEOUT_MS },
    });
    return this.client;
  }

  async staffNames(): Promise<string> {
    const staff = await Employee.find({ isDeleted: { $ne: true } })
      .select("name")
      .limit(MAX_NAME_HINTS)
      .lean();
    return staff.map((employee) => employee.name).join(", ");
  }

  /** The words of a voice note. Staff names are given as hints so they come out spelled right. */
  async transcribe(audio: Buffer, mimeType: string, names: string): Promise<string> {
    const instruction = `Write down exactly what is said in this voice note, in English. Give only the words, nothing else. It is someone telling an assistant who to pay at a hospital in Nigeria: amounts are in naira, and Nigerian banks may be named.${
      names
        ? ` These people may be mentioned; when one of them is the name being said, spell it as it is here: ${names}.`
        : ""
    }`;

    let lastError: unknown;
    for (const model of MODELS) {
      try {
        const response = await this.ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType, data: audio.toString("base64") } },
                { text: instruction },
              ],
            },
          ],
        });
        const text = response.text?.trim();
        if (text) return text;
      } catch (error) {
        lastError = error;
        logger.error(`Voice note could not be written down by ${model}: ${error}`);
      }
    }
    throw lastError ?? new Error("The voice note came back empty");
  }
}

const voiceNotes = new VoiceNotes();

export default voiceNotes;
