/** The parts of window.cableDiagram (src/api/browser.ts) the e2e tests use. */
interface AgentReport {
  name: string;
  summary: { racks: number; devices: number; cables: number; errors: number; warnings: number };
  devices: { name: string; role: string; model: string }[];
  bom: { kind: string; item: string; detail: string; qty: number }[];
}

interface Window {
  cableDiagram?: {
    build(link: string, options?: Record<string, unknown>): Promise<AgentReport>;
    report(): AgentReport;
    project(): unknown;
    open(project: unknown): AgentReport;
    autoCable(options?: Record<string, unknown>): AgentReport;
    shareLink(mode?: 'edit' | 'view'): Promise<string>;
  };
}
