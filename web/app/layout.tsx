import type { Metadata } from "next";
import { Bangers, Bricolage_Grotesque } from "next/font/google";
import "./globals.css";
import SakugaCanvas from "@/components/fx/SakugaCanvas";
import { WalletProvider } from "@/components/wallet/WalletProvider";

const bangers = Bangers({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const body = Bricolage_Grotesque({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Proofly: Discover. Complete. Prove. Earn.",
  description:
    "Proof-based Web3 campaign and reward platform. Complete quests, prove it, and earn.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${bangers.variable} ${body.variable}`}>
      <body className="min-h-screen bg-cream font-sans text-ink antialiased">
        <SakugaCanvas />
        <WalletProvider>
          <div className="relative z-10">{children}</div>
        </WalletProvider>
      </body>
    </html>
  );
}
