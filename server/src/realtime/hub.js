/** Holds the Socket.IO server instance so services/controllers can broadcast. */
let io = null;

export const setIo = (instance) => {
  io = instance;
};

export const getIo = () => {
  if (!io) throw new Error("Socket.IO has not been initialised");
  return io;
};

export const getIoOrNull = () => io;
