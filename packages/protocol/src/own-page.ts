const OWN = /^https?:\/\/(localhost|[^/:@?#]+\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(:\d+)?(\/|\?|#|$)/i;

/** A page the computer serves to itself: it opens only there, unless APX reaches it for another device. */
export const isOwnPage = (url: string): boolean => OWN.test(url);
