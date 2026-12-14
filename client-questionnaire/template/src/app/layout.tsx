import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import { questionnaire } from "@/content/questions";
import { site } from "@/content/site";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-manrope",
});

export const metadata: Metadata = {
  title: questionnaire.title,
  description: `${site.wordmark} and ${site.client}: the setup questionnaire.`,
  robots: { index: false, follow: false },
  applicationName: site.wordmark,
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>{children}</body>
    </html>
  );
}
