import { Link } from "react-router-dom";
import { Menu, Moon, Sun } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

const Navbar1 = ({
  logo = {
    url: "/",
    src: "/stashcast-logo.png",
    alt: "StashCast",
    title: "StashCast",
  },

  menu = [
    { title: "Home", url: "#top" },
    { title: "Features", url: "#features" },
  ],

  auth = {
    login: { title: "Sign in", url: "/login" },
  },

  theme = "light",
  onThemeChange,
  className
}) => {
  const isLight = theme === "light";
  const handleThemeToggle = () => {
    onThemeChange?.(isLight ? "dark" : "light");
  };
  return (
    <section id="top" className={cn("py-4", className)}>
      <div className="container mx-auto px-4 md:px-6">
        {/* Desktop Menu */}
        <nav className="hidden items-center justify-between lg:flex">
          <div className="flex items-center gap-6">
            {/* Logo */}
            <Link to={logo.url || "/"} className="flex items-center gap-2">
              {logo.src && (
                <img
                  src={logo.src}
                  className="max-h-8 w-auto object-contain"
                  alt={logo.alt}
                />
              )}
              <span className="text-lg font-semibold tracking-tighter">
                {logo.title}
              </span>
            </Link>
            <div className="flex items-center gap-1">
              {menu.map((item) => (
                <a
                  key={item.title}
                  href={item.url}
                  className="inline-flex h-10 w-max items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition-colors hover:bg-muted hover:text-accent-foreground"
                >
                  {item.title}
                </a>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" render={<Link to={auth.login.url} />} nativeButton={false}>{auth.login.title}</Button>
            {onThemeChange && (
              <button
                id="landing-theme-toggle-btn"
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                onClick={handleThemeToggle}
                aria-label={isLight ? "Switch to dark mode" : "Switch to light mode"}
                title={isLight ? "Dark mode" : "Light mode"}
              >
                {isLight ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
              </button>
            )}
          </div>
        </nav>

        {/* Mobile Menu */}
        <div className="block lg:hidden">
          <div className="flex items-center justify-between">
            {/* Logo */}
            <Link to={logo.url || "/"} className="flex items-center gap-2">
              {logo.src && (
                <img
                  src={logo.src}
                  className="max-h-8 w-auto object-contain"
                  alt={logo.alt}
                />
              )}
              <span className="text-lg font-semibold tracking-tighter">
                {logo.title}
              </span>
            </Link>
            <div className="flex items-center gap-2">
              {onThemeChange && (
                <button
                  id="landing-mobile-theme-toggle-btn"
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm min-h-11 min-w-11"
                  onClick={handleThemeToggle}
                  aria-label={isLight ? "Switch to dark mode" : "Switch to light mode"}
                  title={isLight ? "Dark mode" : "Light mode"}
                >
                  {isLight ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
                </button>
              )}
              <Sheet>
                <SheetTrigger render={<Button variant="outline" size="icon" className="min-h-11 min-w-11" aria-label="Open navigation menu" />}><Menu className="size-4" aria-hidden="true" /></SheetTrigger>
              <SheetContent className="overflow-y-auto">
                <SheetHeader>
                  <SheetTitle>
                    <Link to={logo.url || "/"} className="flex items-center gap-2">
                      {logo.src && (
                        <img
                          src={logo.src}
                          className="max-h-8 w-auto object-contain"
                          alt={logo.alt}
                        />
                      )}
                      <span className="text-lg font-semibold tracking-tighter">
                        {logo.title}
                      </span>
                    </Link>
                  </SheetTitle>
                </SheetHeader>
                <div className="flex flex-col gap-6 p-4">
                  <div className="flex flex-col gap-4">
                    {menu.map((item) => (
                      <a key={item.title} href={item.url} className="text-md font-semibold">
                        {item.title}
                      </a>
                    ))}
                  </div>
                  <Button render={<Link to={auth.login.url} />} nativeButton={false}>{auth.login.title}</Button>
                </div>
              </SheetContent>
              </Sheet>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export { Navbar1 };
