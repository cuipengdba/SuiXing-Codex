export function fault(message,httpStatus=400){throw Object.assign(new Error(message),{httpStatus})}
