import type { Ionicons } from "@expo/vector-icons";
import {
  HELP_TOPICS as SHARED_HELP_TOPICS,
  type HelpFAQData,
  type HelpSectionData,
  type HelpTopicData,
} from "@spinova/content";

export type HelpSection = Omit<HelpSectionData, "icon"> & {
  icon?: keyof typeof Ionicons.glyphMap;
};

export type HelpFAQ = HelpFAQData;

export type HelpTopicDetail = Omit<HelpTopicData, "icon" | "sections"> & {
  icon: keyof typeof Ionicons.glyphMap;
  sections: HelpSection[];
};

export const HELP_TOPICS = SHARED_HELP_TOPICS as Record<
  string,
  HelpTopicDetail
>;

export const getAllHelpTopics = (): HelpTopicDetail[] =>
  Object.values(HELP_TOPICS);

export const getHelpTopicById = (id: string): HelpTopicDetail | undefined =>
  HELP_TOPICS[id] ?? HELP_TOPICS.other;
