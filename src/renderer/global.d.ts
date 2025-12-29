import type { IPC } from "@shared/ipc";

declare global {
  interface Window {
    afLoader?: IPC;
  }
}

export {};

