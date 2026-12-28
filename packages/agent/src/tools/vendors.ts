// Reading apps through their vendors' own servers (ADR-0011).
import { z } from "zod";
import { appTool, date, endOf, id, none, startOf } from "./app-tool.js";

/** Calendly names a booking by its web address. The model sometimes gives only the last part. */
const bookingUri = (booking: string) =>
  `https://api.calendly.com/scheduled_events/${booking.replace(/\/+$/, "").split("/").at(-1) ?? ""}`;

export const vendorAppTools = [
  appTool({
    name: "get_calendly_account",
    app: "calendly",
    task: "calendar",
    action: "account",
    description: "Get the Calendly user. Start here: list_bookings needs its uri.",
    input: none,
    activity: "Opening your bookings",
    arguments: () => ({}),
  }),
  appTool({
    name: "list_bookings",
    app: "calendly",
    task: "calendar",
    action: "bookings",
    description:
      "List the Calendly bookings between two dates, 15 at a time. For more, pass next_page_token as page_token.",
    input: z.object({
      user_uri: z.url().max(300),
      from: date,
      to: date,
      page_token: z.string().max(1_000).optional(),
    }),
    activity: "Looking at your bookings",
    arguments: ({ user_uri, from, to, page_token }) => ({
      user: user_uri,
      page_token,
      min_start_time: startOf(from),
      max_start_time: endOf(to),
    }),
  }),
  appTool({
    name: "list_booking_guests",
    app: "calendly",
    task: "calendar",
    action: "guests",
    description: "See who made a Calendly booking and what they answered.",
    input: z.object({ booking: z.string().trim().min(1).max(300).describe("The booking's uri") }),
    activity: "Looking at a booking",
    arguments: ({ booking }) => ({ uri: bookingUri(booking) }),
  }),
  appTool({
    name: "search_notion",
    app: "notion",
    task: "files",
    action: "search",
    description: "Search the company's Notion pages.",
    input: z.object({ query: z.string().trim().min(1).max(300) }),
    activity: "Searching your notes",
    arguments: (input) => input,
  }),
  appTool({
    name: "read_notion_page",
    app: "notion",
    task: "files",
    action: "page",
    description: "Read a Notion page or database found with search_notion.",
    input: z.object({ id: z.string().trim().min(1).max(500).describe("Its ID or web address") }),
    activity: "Reading your notes",
    arguments: (input) => input,
  }),
  appTool({
    name: "get_buffer_account",
    app: "buffer",
    task: "social_media",
    action: "account",
    description:
      "Get the Buffer account. Start here: the other Buffer tools need its organization.",
    input: none,
    activity: "Opening your social media",
    arguments: () => ({}),
  }),
  appTool({
    name: "list_social_channels",
    app: "buffer",
    task: "social_media",
    action: "channels",
    description: "List the social media accounts connected to Buffer.",
    input: z.object({ organization_id: id }),
    activity: "Looking up your social media",
    arguments: ({ organization_id }) => ({ organizationId: organization_id }),
  }),
  appTool({
    name: "list_social_posts",
    app: "buffer",
    task: "social_media",
    action: "posts",
    description: "List social media posts with a certain status in Buffer.",
    input: z.object({
      organization_id: id,
      status: z
        .array(z.enum(["draft", "needs_approval", "scheduled", "sending", "sent", "error"]))
        .min(1)
        .default(["scheduled"]),
    }),
    activity: "Looking at your posts",
    arguments: ({ organization_id, status }) => ({ organizationId: organization_id, status }),
  }),
  appTool({
    name: "social_media_results",
    app: "buffer",
    task: "social_media",
    action: "results",
    description: "Add up how all social media posts did between two dates.",
    input: z.object({ organization_id: id, from: date, to: date }),
    activity: "Looking at how your posts did",
    arguments: ({ organization_id, from, to }) => ({
      organizationId: organization_id,
      startDateTime: startOf(from),
      endDateTime: endOf(to),
    }),
  }),
  appTool({
    name: "list_wordpress_sites",
    app: "wordpress",
    task: "website_content",
    action: "sites",
    description: "List the company's WordPress.com sites.",
    input: none,
    activity: "Looking up your website",
    arguments: () => ({}),
  }),
  appTool({
    name: "read_wordpress_site",
    app: "wordpress",
    task: "website_content",
    action: ({ what }) => what,
    description:
      "Read the newest posts, pages or comments of a WordPress.com site, or its visitors.",
    input: z.object({
      site: id.describe("Its ID or domain"),
      what: z.enum(["posts", "pages", "comments", "visitors"]),
    }),
    activity: "Looking at your website",
    arguments: ({ site }) => ({ wpcom_site: site }),
  }),
];
