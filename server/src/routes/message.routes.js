import Router from "express";
import { abortUpload, getMessage, getUploadUrl, sendMessage, toggleReaction, deleteForMe, deleteForEveryone, editMessage, getLinkPreview, getSearchMessages, toggleStarMessage, getStarredMessages, forwardMessage, getSharedMedia } from "../controllers/message.controller.js";
import authenticate from "../middlewares/auth.middleware.js";
const router = Router();

//& @desc    Getting direct upload ticket (Browser Upload -> OCI Storage)
//& @route   POST /api/v1/messages/upload-url
//& @access  Private
router.post("/upload-url", authenticate, getUploadUrl);

//& @desc    Abort an upload and clean up completed files
//& @route   POST /api/v1/messages/abort-upload
//& @access  Private
router.post("/abort-upload", authenticate, abortUpload);

//& @desc    Toggle reaction on a message
//& @route   POST /api/v1/messages/react/:messageId
//& @access  Private
router.post("/react/:messageId", authenticate, toggleReaction);

//& @desc    Delete message for me
//& @route   DELETE /api/v1/messages/delete-for-me/:id
//& @access  Private
router.delete("/delete-for-me/:id", authenticate, deleteForMe);

//& @desc    Delete message for everyone
//& @route   DELETE /api/v1/messages/delete-for-everyone/:id
//& @access  Private
router.delete("/delete-for-everyone/:id", authenticate, deleteForEveryone);

//& @desc    Edit a message
//& @route   PATCH /api/v1/messages/edit/:id
//& @access  Private
//& id -> Receiver Id
router.patch("/edit/:id", authenticate, editMessage);

//& @desc    Send a message
//& @route   POST /api/v1/messages/send/:id
//& @access  Private
//& id -> Receiver Id
router.post("/send/:id", authenticate, sendMessage);

//& @desc    Get Link Preview
//& @route   GET /api/v1/messages/link-preview
//& @access  Private
router.get("/link-preview", authenticate, getLinkPreview);


//& @desc    Global search across all user's conversations
//& @route   GET /api/v1/messages/search?q=keyword
//& @access  Private
router.get("/search", authenticate, getSearchMessages)

//& @desc    Toggle star/bookmark on a message (private per user)
//& @route   POST /api/v1/messages/star/:messageId
//& @access  Private
router.post("/star/:messageId", authenticate, toggleStarMessage);

//& @desc    Get all starred messages for logged-in user (filterable + cursor paginated)
//& @route   GET /api/v1/messages/starred?category=all&before=ISO&beforeId=ObjectId&limit=20
//& @access  Private
router.get("/starred", authenticate, getStarredMessages);

//& @desc    Forward a message to 1–5 contacts (zero media re-upload)
//& @route   POST /api/v1/messages/forward
//& @access  Private
router.post("/forward", authenticate, forwardMessage);

//& @desc    Get shared Media, Audio, Docs, or Links for a conversation
//& @route   GET /api/v1/messages/shared/:contactId?tab=media&before=ISO&beforeId=ObjectId&limit=20
//& @access  Private
router.get("/shared/:contactId", authenticate, getSharedMedia);

//& @desc    Getting messages between two users
//& @route   GET /api/v1/messages/:id
//& @access  Private
//& id -> Receiver Id
router.get("/:id", authenticate, getMessage);

export default router;