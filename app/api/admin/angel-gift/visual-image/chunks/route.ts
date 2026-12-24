import { makeAdminGifChunkHandler } from '@/lib/admin-gif-chunk-route'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const handle=makeAdminGifChunkHandler('angel-visual')
export const GET=handle
export const POST=handle
export const PUT=handle
