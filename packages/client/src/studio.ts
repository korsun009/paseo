export type StudioOperation =
  | "image"
  | "image-edit"
  | "video"
  | "music"
  | "3d"
  | "speech"
  | "transcription"
  | "embedding"
  | "rerank"
  | "decision"
  | "vision"
  | "ocr"
  | "search";
export interface StudioModel {
  connectionId: string;
  source: string;
  model: string;
  name: string;
  operation: StudioOperation;
  route: string;
  verified: boolean;
  detail?: string;
  price?: string;
}
export interface StudioInput {
  connectionId: string;
  model: string;
  operation: StudioOperation;
  project: string;
  session: string;
  prompt: string;
  inputPath?: string;
  voice?: string;
  size?: string;
  items?: string[];
  requestId: string;
  route: string;
}
export interface StudioJob extends StudioInput {
  id: string;
  source: string;
  status: "running" | "completed" | "failed" | "cancelled" | "interrupted";
  createdAt: string;
  updatedAt: string;
  files: string[];
  error?: string;
  text?: string;
  progress?: number;
}
export interface StudioActions {
  listStudioModels(filter?: {
    connectionId?: string;
    operation?: StudioOperation;
    query?: string;
    offset?: number;
  }): Promise<{ models: StudioModel[]; total: number }>;
  startStudioJob(input: StudioInput): Promise<StudioJob>;
  getStudioJob(id: string): Promise<StudioJob>;
  cancelStudioJob(id: string): Promise<StudioJob>;
  listStudioJobs(filter?: { project?: string; session?: string }): Promise<StudioJob[]>;
  readStudioPreview(id: string, index: number): Promise<{ dataUrl: string }>;
}
