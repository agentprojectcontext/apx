const OWN = /^https?:\/\/(localhost|[^/:@?#]+\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(:\d+)?(\/|\?|#|$)/i;

/** A page the computer serves to itself: it opens only there, unless APX reaches it for another device. */
export const isOwnPage = (url: string): boolean => OWN.test(url);

const PRIVATE =
  /^https?:\/\/(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[^/:@?#]+\.(local|ts\.net))(:\d+)?(\/|\?|#|$)/i;

/** A page of the owner's own network, their tailnet included: an agent's preview or a device, not a site. */
export const isHomePage = (url: string): boolean => isOwnPage(url) || PRIVATE.test(url);
