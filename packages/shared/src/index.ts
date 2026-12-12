export type AuthProvider = "google" | "github";
export type FeedMode = "for-you" | "latest";
export interface PublicProfile { id:string; username:string; displayName:string; avatarUrl:string|null; bio:string|null }
export interface PublicPost { id:string; author:PublicProfile; body:string; createdAt:string; tags:string[]; likeCount:number; commentCount:number }
