import Swal from 'sweetalert2';

export const showAlert = (message, type = 'error') => {
  return Swal.fire({
    title: type === 'error' ? 'Error' : 'Notification',
    text: message,
    icon: type,
    confirmButtonColor: '#ea580c',
    customClass: {
      popup: 'rounded-4 shadow-sm border-0'
    }
  });
};

export const showConfirm = (message) => {
  return Swal.fire({
    title: 'Are you sure?',
    text: message,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#ea580c',
    cancelButtonColor: '#6c757d',
    confirmButtonText: 'Yes',
    customClass: {
      popup: 'rounded-4 shadow-sm border-0'
    }
  });
};

// Asked before leaving a create/edit form that has unsaved changes. Resolves true to discard.
export const confirmDiscard = async () => {
  const result = await Swal.fire({
    title: 'Discard changes?',
    text: 'You have unsaved changes. If you leave now, they will be lost.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc3545',
    cancelButtonColor: '#6c757d',
    confirmButtonText: 'Discard',
    cancelButtonText: 'Keep Editing',
    reverseButtons: true,
    focusCancel: true,
    // Above every form modal in the app
    didOpen: () => { Swal.getContainer().style.zIndex = '20000'; },
    customClass: {
      popup: 'rounded-4 shadow-sm border-0'
    }
  });
  return result.isConfirmed;
};

export const showToast =(title, message = '', type = 'info') => {
  const Toast = Swal.mixin({
    toast: true,
    position: 'top-end',
    showCancelButton: false,
    showConfirmButton: false,
    timer: 5000,
    timerProgressBar: true,
    didOpen: (toast) => {
      toast.addEventListener('mouseenter', Swal.stopTimer)
      toast.addEventListener('mouseleave', Swal.resumeTimer)
    }
  });

  return Toast.fire({
    icon: type,
    title: title,
    text: message
  });
};
