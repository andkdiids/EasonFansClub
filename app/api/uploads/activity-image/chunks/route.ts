import { makeAdminGifChunkHandler } from '@/lib/admin-gif-chunk-route'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const handle=makeAdminGifChunkHandler('activity-cover')
export const GET=handle
export const POST=handle
export const PUT=handle
