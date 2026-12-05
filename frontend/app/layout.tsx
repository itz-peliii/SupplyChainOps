import type { Metadata } from "next";
import "./globals.css";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import { AgentProvider } from "./components/AgentContext";

export const metadata: Metadata = {
  title: "SupplyChainOps",
  description: "Autonomous Inventory & Restocking Agent",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background font-body antialiased">
        <link
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Source+Code+Pro:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=block"
          rel="stylesheet"
        />
        <AgentProvider>
          <div className="min-h-screen flex">
            <Sidebar />
            <div className="flex-1 min-w-0 flex flex-col">
              <Topbar />
              <main className="flex-1 min-w-0">{children}</main>
            </div>
          </div>
        </AgentProvider>
      </body>
    </html>
  );
}