import {
  Search,
  Shield,
  Clock,
  MessageSquare,
  GitCompare,
  Users,
} from "lucide-react";

export const WORKSPACE_NAV_ITEMS = [
  { href: "/search", label: "Explorer", icon: Search },
  { href: "/frameworks-builder", label: "Policies", icon: Shield },
  { href: "/scheduler", label: "Scheduler", icon: Clock },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/compare", label: "Compare", icon: GitCompare },
  { href: "/team", label: "Team", icon: Users },
] as const;
