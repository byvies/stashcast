import { Navbar1 } from "@/components/landing-page/navbar1";
import { Hero115 } from "@/components/landing-page/hero115";
import { Feature43 } from "@/components/landing-page/feature43";
import { Footer2 } from "@/components/landing-page/footer2";

export default function LandingPage1({ theme, onThemeChange }) {
  return (
    <main className="flex w-full flex-col">
      <Navbar1 theme={theme} onThemeChange={onThemeChange} />
      <Hero115
        buttons={{
          primary: { text: "Sign in to Workspace", url: "/login" },
        }}
      />
      <div id="features">
        <Feature43 />
      </div>
      <Footer2 legalLinks={[]} />
    </main>
  );
}